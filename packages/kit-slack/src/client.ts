// createSlack: the apps, the stores and what hangs from them. Sessions are always bound to ONE connection and to its owner.
import { patchConnection } from "./patch.ts";
import { createCallers, type Caller } from "./caller.ts";
import { createCredentialManager } from "./credentials.ts";
import { downloadFile, uploadFile, type DownloadedFile, type UploadInput } from "./files.ts";
import { SlackDeclarationError, SlackError, isSlackError } from "./errors.ts";
import {
  directPeers,
  getConversation,
  getPerson,
  membersOf,
  type SlackConversation,
  type SlackPerson,
} from "./conversations.ts";
import { readAround, readThread, resolveMessageText, type ContextResult } from "./context.ts";
import { createMemoryJournal } from "./memory.ts";
import {
  createListener,
  type AccessChanged,
  type DedupeStore,
  type DeliveredMessage,
  type Listener,
  type ListenerOptions,
  type ConnectionLostReason,
} from "./listener.ts";
import { defineListening, directPeersAllow, listenRefusal } from "./listening.ts";
import { createOAuth, type OAuth } from "./oauth.ts";
import { readConversation, type ReadOptions, type ReadResult } from "./reading.ts";
import { checkScopes, type ScopeCheck, CAPABILITY_OF_KIND } from "./scopes.ts";
import {
  deleteMessage,
  editMessage,
  findOwnMessage,
  permalinkOf,
  reactToMessage,
  sendDirect,
  sendMessage,
  type SendInput,
  type Sent,
} from "./send.ts";
import { createSocketRunner, type SocketLike, type SocketStatus } from "./socket.ts";
import type { Mrkdwn } from "./text.ts";
import type { ResolvedText } from "./text.ts";
import { createTransport, type TransportOptions } from "./transport.ts";
import type {
  ConnectionStore,
  DeliveryJournal,
  ListeningSpec,
  OAuthStateStore,
  SlackAppConfig,
  SlackCapability,
  SlackConnection,
  SlackLogger,
} from "./types.ts";
import type { SlackFileRef } from "./messages.ts";

export interface SlackOptions extends TransportOptions {
  apps: readonly SlackAppConfig[];
  store: ConnectionStore;
  /** Where OAuth starts are remembered until the person comes back. */
  states: OAuthStateStore;
  /** Fixed keys only: never a text, a file URL, a token or a code. */
  log?: SlackLogger;
  /** Hosts a file download or upload address may point to (default: Slack's own). */
  fileHosts?: readonly string[];
  /**
   * The project's note of what was acknowledged and not yet delivered. The default lives in memory and survives nothing: with it,
   * a crash after the acknowledgement loses the message without a trace. Production gives one on its database.
   */
  journal?: DeliveryJournal;
}

export interface ListenOptions {
  /** Called once per message with the audience. At least once: deduplicate on `deliveryId`. */
  onMessage: (message: DeliveredMessage) => Promise<void>;
  onDeliveryFailed?: (deliveryId: string, error: unknown) => void;
  onConnectionLost?: (
    connection: SlackConnection,
    reason: ConnectionLostReason,
  ) => Promise<void> | void;
  /**
   * A message was acknowledged and then not delivered (a failure of the store, of Slack, of the handler, a restart, an overload).
   * Backfill that conversation. Never carries the text.
   */
  onUndelivered?: ListenerOptions["onUndelivered"];
  /** Somebody may no longer see a conversation (left, archived, converted to private), or its id changed. Call `recheckAudience`. */
  onAccessChanged?: (change: AccessChanged) => void;
  /** A socket was down, or envelopes were refused: events may have been missed between `from` and `to`. Run a backfill. */
  onGap?: (gap: { appId: string; from: number; to: number }) => void;
  /** An app can no longer connect (Socket Mode off, app token refused). */
  onFatal?: (appId: string, reason: string) => void;
  dedupe?: DedupeStore;
  /**
   * False: no Socket Mode. The listener is configured for the HTTP route (`slack.listener.accept`) and nothing connects.
   * Default true.
   */
  socket?: boolean;
  /** Attempts of `onMessage` before it is given up (the message is then reported to `onDeliveryFailed`). Default 3. */
  deliveryAttempts?: number;
  /** A handler that takes longer than this fails its attempt. Default 30000. */
  handlerTimeoutMs?: number;
  /** Messages handled at the same time. Default 16. */
  concurrency?: number;
  /** Messages waiting for a place; beyond it envelopes are not acknowledged and Slack sends them again. Default 1000. */
  queueMax?: number;
  /** For tests: how a WebSocket is made. */
  createSocket?: (url: string) => SocketLike;
  random?: () => number;
  /** A connection with no frame and no ping for this long is dead (default 30000, the official SDK's wait for a server ping). */
  silenceTimeoutMs?: number;
  helloTimeoutMs?: number;
  watchdogIntervalMs?: number;
  stableAfterMs?: number;
  /** See `SocketOptions.overloadQuietMs`. */
  overloadQuietMs?: number;
  baseBackoffMs?: number;
  maxBackoffMs?: number;
}

export interface Listening {
  /**
   * Stops the sockets, then waits up to `timeoutMs` (default 10000) for the work in hand. `unfinished` is what was left: it stays
   * in the journal and is reported through `onUndelivered` ("restart") at the next start.
   */
  stop(options?: { timeoutMs?: number }): Promise<{ unfinished: number }>;
  status(): Record<string, SocketStatus>;
}

export interface SlackSession {
  readonly connection: SlackConnection;
  conversation(channelId: string, options?: { checkGuests?: boolean }): Promise<SlackConversation>;
  person(userId: string): Promise<SlackPerson>;
  members(channelId: string): Promise<string[] | null>;
  /** Catch-up read from a marker: see `ReadResult`. */
  read(channelId: string, options?: ReadOptions): Promise<ReadResult>;
  thread(channelId: string, threadTs: string): Promise<ContextResult>;
  around(
    channelId: string,
    ts: string,
    options?: { before?: number; after?: number },
  ): Promise<ContextResult>;
  resolveText(text: string): Promise<ResolvedText>;
  permalink(channelId: string, ts: string): Promise<string>;
  /** The file is downloaded only from the conversation its message was read in, and only while that conversation may be read. */
  download(file: SlackFileRef, options?: { maxBytes?: number }): Promise<DownloadedFile>;
  send(input: SendInput): Promise<Sent>;
  sendDirect(input: {
    userIds: readonly string[];
    text: string | Mrkdwn;
    threadTs?: string;
  }): Promise<Sent>;
  edit(input: { channel: string; ts: string; text: string | Mrkdwn }): Promise<Sent>;
  remove(input: { channel: string; ts: string }): Promise<void>;
  react(input: {
    channel: string;
    ts: string;
    name: string;
    remove?: boolean;
  }): Promise<{ alreadyDone: boolean }>;
  upload(input: UploadInput): Promise<{ fileId: string }>;
  /** Looks for a message this connection sent, to settle an `unknown_outcome`. */
  findOwnMessage: (
    input: Parameters<typeof findOwnMessage>[1],
  ) => ReturnType<typeof findOwnMessage>;
}

export interface Slack {
  oauth: OAuth;
  listener: Listener;
  /** Starts Socket Mode for every app that has an app token. */
  listen(options: ListenOptions): Promise<Listening>;
  /** Everything here takes the owner and answers a connection of somebody else exactly like one that does not exist. */
  connections: {
    get(id: string, ownerId: string): Promise<SlackConnection>;
    listByOwner(ownerId: string): Promise<SlackConnection[]>;
    /** Declares what the connection hears. Returns what is missing for it to hear that: a kind without its scope hears nothing. */
    setListening(
      id: string,
      ownerId: string,
      listening: ListeningSpec,
    ): Promise<{ connection: SlackConnection; scopeCheck: ScopeCheck }>;
    pause(id: string, ownerId: string): Promise<SlackConnection>;
    resume(id: string, ownerId: string): Promise<SlackConnection>;
    /** The scopes the token of THIS connection holds against what the capabilities need. */
    checkScopes(
      id: string,
      ownerId: string,
      capabilities: readonly SlackCapability[],
    ): Promise<ScopeCheck>;
  };
  /**
   * Who of the connections of an app can still see a conversation right now, each asked with its OWN token and judged against its
   * listening. Use it after `onAccessChanged`. `unknown` are the connections that could not be asked: treat them as no longer able
   * to see it until a later check says otherwise.
   */
  recheckAudience(input: {
    appId: string;
    channelId: string;
  }): Promise<{ canSee: string[]; cannotSee: string[]; unknown: string[] }>;
  /** The session of a connection, only if `ownerId` owns it. */
  session(connectionId: string, ownerId: string): Promise<SlackSession>;
  /** The session of the owner's connection in a workspace; with one connection no workspace is needed. */
  sessionFor(ownerId: string, teamId?: string): Promise<SlackSession>;
}

const nonEmpty = (value: unknown): boolean =>
  typeof value === "function" || (typeof value === "string" && value.trim() !== "");

export function createSlack(options: SlackOptions): Slack {
  if (options.apps.length === 0)
    throw new SlackDeclarationError("declare at least one app: createSlack({ apps: [...] })");
  const apps = new Map<string, SlackAppConfig>();
  for (const app of options.apps) {
    if (apps.has(app.appId))
      throw new SlackDeclarationError(`app "${app.appId}" is declared twice`);
    for (const other of apps.values())
      if (other.teamId === app.teamId)
        throw new SlackDeclarationError(
          `workspace "${app.teamId}" has two apps: declare one internal app per workspace`,
        );
    // An empty secret is a setting that did not arrive: it fails here, not at the first request that would trust it.
    for (const [name, value] of [
      ["clientId", app.clientId],
      ["clientSecret", app.clientSecret],
      ["appToken", app.appToken],
      ["signingSecret", app.signingSecret ?? "set"],
    ] as const)
      if (!nonEmpty(value)) throw new SlackDeclarationError(`app "${app.appId}": ${name} is empty`);
    apps.set(app.appId, app);
  }
  const { store, states } = options;
  const journal = options.journal ?? createMemoryJournal();
  const transport = createTransport(options);
  const credentials = createCredentialManager({ store, apps, transport });
  const callers = createCallers({ store, apps, transport, credentials, log: options.log });
  const oauth = createOAuth({
    apps,
    store,
    states,
    transport,
    ...(options.log ? { log: options.log } : {}),
  });
  const hostOptions = (extra: { maxBytes?: number } = {}) => ({
    ...(extra.maxBytes !== undefined ? { maxBytes: extra.maxBytes } : {}),
    ...(options.fileHosts ? { hosts: options.fileHosts } : {}),
  });

  const notFound = () =>
    new SlackError({
      kind: "not_found",
      operation: "connection",
      hint: "There is no such connection for this person.",
    });

  const refused = (operation: string) =>
    new SlackError({
      kind: "forbidden",
      operation,
      hint: "This connection is paused or does not listen to that conversation: nothing is read from it.",
    });

  /**
   * The owner's decision applies to every read, not only to delivery: a paused connection reads nothing, and a conversation outside
   * the listening (kind, channels, exclusions, direct peers) is not read. It judges the connection as it is stored NOW.
   */
  async function readable(
    caller: Caller,
    channelId: string,
    operation: string,
    conversationOptions: { checkGuests?: boolean } = {},
  ): Promise<SlackConversation> {
    const first = await store.get(caller.connection.id);
    if (!first || first.status !== "active") throw refused(operation);
    const info = await getConversation(caller, channelId);
    if (listenRefusal(first, { id: info.id, kind: info.kind }) !== null) throw refused(operation);
    let others: readonly string[] | null | undefined;
    if ((info.kind === "im" || info.kind === "mpim") && first.listening.directPeers !== undefined) {
      others = await directPeers(caller, info.id, info.kind);
      if (others === null || !directPeersAllow(first, others)) throw refused(operation);
    }
    // What the owner decided while Slack was being asked counts: the connection is read again and judged again.
    const current = await store.get(caller.connection.id);
    if (!current || current.status !== "active") throw refused(operation);
    if (listenRefusal(current, { id: info.id, kind: info.kind }) !== null) throw refused(operation);
    if (others !== undefined && !directPeersAllow(current, others ?? [])) throw refused(operation);
    // Guests are looked up only for a conversation that may be read.
    return conversationOptions.checkGuests
      ? getConversation(caller, channelId, conversationOptions)
      : info;
  }

  async function active(caller: Caller, operation: string): Promise<void> {
    const current = await store.get(caller.connection.id);
    if (!current || current.status !== "active") throw refused(operation);
  }

  function sessionOf(caller: Caller): SlackSession {
    return {
      connection: caller.connection,
      conversation: (id, opts) => readable(caller, id, "conversation", opts),
      async person(id) {
        await active(caller, "person");
        return getPerson(caller, id);
      },
      async members(id) {
        await readable(caller, id, "members");
        return membersOf(caller, id);
      },
      async read(id, opts) {
        await readable(caller, id, "read");
        return readConversation(caller, id, opts);
      },
      async thread(id, ts) {
        await readable(caller, id, "thread");
        return readThread(caller, id, ts);
      },
      async around(id, ts, opts) {
        await readable(caller, id, "around");
        return readAround(caller, id, ts, opts);
      },
      async resolveText(text) {
        await active(caller, "resolveText");
        return resolveMessageText(caller, text, {
          channelAllowed: (id) =>
            readable(caller, id, "resolveText").then(
              () => true,
              () => false,
            ),
        });
      },
      async permalink(id, ts) {
        await readable(caller, id, "permalink");
        return permalinkOf(caller, id, ts);
      },
      async download(file, opts) {
        // A file that was not read from a conversation says nothing about who may see it: it is not downloaded.
        if (file.channelId === null) throw refused("download");
        await readable(caller, file.channelId, "download");
        return downloadFile(caller, file, hostOptions(opts));
      },
      send: (input) => sendMessage(caller, input),
      sendDirect: (input) => sendDirect(caller, input),
      edit: (input) => editMessage(caller, input),
      remove: (input) => deleteMessage(caller, input),
      react: (input) => reactToMessage(caller, input),
      upload: (input) => uploadFile(caller, input, hostOptions()),
      async findOwnMessage(input) {
        await readable(caller, input.channel, "findOwnMessage");
        return findOwnMessage(caller, input);
      },
    };
  }

  async function owned(id: string, ownerId: string): Promise<SlackConnection> {
    const connection = await store.get(id);
    if (!connection || ownerId === "" || connection.ownerId !== ownerId) throw notFound();
    return connection;
  }

  async function update(
    id: string,
    ownerId: string,
    change: (connection: SlackConnection) => SlackConnection,
  ): Promise<SlackConnection> {
    await owned(id, ownerId);
    // Whoever the owner is, the change is applied to what is stored now and written only if nobody wrote meanwhile.
    const next = await patchConnection(store, id, (current) => {
      if (current.ownerId !== ownerId) throw notFound();
      return change(current);
    });
    if (!next) throw notFound();
    return next;
  }

  const listener = (listen: ListenOptions): Listener =>
    createListener({
      apps,
      store,
      transport,
      callers,
      journal,
      onMessage: listen.onMessage,
      ...(listen.onDeliveryFailed ? { onDeliveryFailed: listen.onDeliveryFailed } : {}),
      ...(listen.onConnectionLost ? { onConnectionLost: listen.onConnectionLost } : {}),
      ...(listen.onUndelivered ? { onUndelivered: listen.onUndelivered } : {}),
      ...(listen.onAccessChanged ? { onAccessChanged: listen.onAccessChanged } : {}),
      ...(listen.dedupe ? { dedupe: listen.dedupe } : {}),
      ...(listen.deliveryAttempts !== undefined
        ? { deliveryAttempts: listen.deliveryAttempts }
        : {}),
      ...(listen.handlerTimeoutMs !== undefined
        ? { handlerTimeoutMs: listen.handlerTimeoutMs }
        : {}),
      ...(listen.concurrency !== undefined ? { concurrency: listen.concurrency } : {}),
      ...(listen.queueMax !== undefined ? { queueMax: listen.queueMax } : {}),
      ...(options.log ? { log: options.log } : {}),
    });

  // The HTTP receiver shares one listener whose handler is set by `listen`. Before it there is nothing to deliver to: nothing
  // is accepted, so Slack's own retry covers the start.
  let http: Listener | null = null;
  const unconfigured: Listener = {
    receive: async () => ({ status: "ignored" }),
    accept: async () => false,
    idle: async () => undefined,
    drain: async () => ({ unfinished: 0 }),
    reportPending: async () => 0,
  };

  return {
    oauth,
    get listener() {
      return http ?? unconfigured;
    },
    async listen(listenOptions) {
      const shared = listener(listenOptions);
      http = shared;
      // What a previous run left in the journal is reported before anything new is taken.
      await shared.reportPending();
      const runners = new Map<string, ReturnType<typeof createSocketRunner>>();
      if (listenOptions.socket !== false) {
        for (const app of apps.values()) {
          const lastFrameAt = await journal.lastFrame(app.appId).catch(() => null);
          runners.set(
            app.appId,
            createSocketRunner({
              app,
              transport,
              accept: (appId, payload) => shared.accept(appId, payload),
              lastFrameAt,
              onFrame: (at) => void journal.saveLastFrame(app.appId, at).catch(() => undefined),
              ...(listenOptions.onGap ? { onGap: listenOptions.onGap } : {}),
              onFatal: (reason) => listenOptions.onFatal?.(app.appId, reason),
              ...(options.log ? { log: options.log } : {}),
              ...(listenOptions.createSocket ? { createSocket: listenOptions.createSocket } : {}),
              ...(listenOptions.random ? { random: listenOptions.random } : {}),
              ...(listenOptions.silenceTimeoutMs !== undefined
                ? { silenceTimeoutMs: listenOptions.silenceTimeoutMs }
                : {}),
              ...(listenOptions.helloTimeoutMs !== undefined
                ? { helloTimeoutMs: listenOptions.helloTimeoutMs }
                : {}),
              ...(listenOptions.watchdogIntervalMs !== undefined
                ? { watchdogIntervalMs: listenOptions.watchdogIntervalMs }
                : {}),
              ...(listenOptions.stableAfterMs !== undefined
                ? { stableAfterMs: listenOptions.stableAfterMs }
                : {}),
              ...(listenOptions.overloadQuietMs !== undefined
                ? { overloadQuietMs: listenOptions.overloadQuietMs }
                : {}),
              ...(listenOptions.baseBackoffMs !== undefined
                ? { baseBackoffMs: listenOptions.baseBackoffMs }
                : {}),
              ...(listenOptions.maxBackoffMs !== undefined
                ? { maxBackoffMs: listenOptions.maxBackoffMs }
                : {}),
            }),
          );
        }
        await Promise.all([...runners.values()].map((runner) => runner.start()));
      }
      return {
        stop: async (stopOptions = {}) => {
          await Promise.all([...runners.values()].map((runner) => runner.stop()));
          return shared.drain(stopOptions.timeoutMs ?? 10_000);
        },
        status: () =>
          Object.fromEntries([...runners].map(([appId, runner]) => [appId, runner.status()])),
      };
    },
    connections: {
      get: (id, ownerId) => owned(id, ownerId),
      listByOwner: (ownerId) => store.listByOwner(ownerId),
      async setListening(id, ownerId, listening) {
        const declared = defineListening(listening);
        const connection = await update(id, ownerId, (current) => ({
          ...current,
          listening: declared,
        }));
        const capabilities = declared.kinds.map((kind) => CAPABILITY_OF_KIND[kind]);
        return { connection, scopeCheck: checkScopes(connection.scopes, capabilities) };
      },
      pause: (id, ownerId) =>
        update(id, ownerId, (current) => ({
          ...current,
          status: current.status === "active" ? "paused" : current.status,
        })),
      resume: (id, ownerId) =>
        update(id, ownerId, (current) => ({
          ...current,
          status: current.status === "paused" ? "active" : current.status,
        })),
      async checkScopes(id, ownerId, capabilities) {
        const connection = await owned(id, ownerId);
        return checkScopes(connection.scopes, capabilities);
      },
    },
    async recheckAudience(input) {
      const app = apps.get(input.appId);
      if (!app) throw new SlackDeclarationError(`no app "${input.appId}" is declared`);
      const canSee: string[] = [];
      const cannotSee: string[] = [];
      const unknown: string[] = [];
      const connections = await store.listByTeam(app.appId, app.teamId);
      for (const connection of connections) {
        if (connection.status !== "active") {
          cannotSee.push(connection.id);
          continue;
        }
        try {
          const caller = await callers(connection.id);
          // Slack answers a conversation the person is not in with not_found: an answer is the proof of being able to see it.
          const info = await getConversation(caller, input.channelId);
          const peers =
            (info.kind === "im" || info.kind === "mpim") && connection.listening.directPeers
              ? await directPeers(caller, info.id, info.kind)
              : undefined;
          if (listenRefusal(connection, { id: info.id, kind: info.kind }) !== null)
            cannotSee.push(connection.id);
          else if (peers === null) unknown.push(connection.id);
          else if (peers !== undefined && !directPeersAllow(connection, peers))
            cannotSee.push(connection.id);
          else canSee.push(connection.id);
        } catch (error) {
          if (isSlackError(error) && (error.kind === "not_found" || error.kind === "forbidden"))
            cannotSee.push(connection.id);
          else unknown.push(connection.id);
        }
      }
      return { canSee, cannotSee, unknown };
    },
    async session(connectionId, ownerId) {
      const connection = await store.get(connectionId);
      // The same answer for "not yours" and "not there": a connection of another person is not even confirmed to exist.
      if (!connection || connection.ownerId !== ownerId) throw notFound();
      return sessionOf(await callers(connectionId));
    },
    async sessionFor(ownerId, teamId) {
      const mine = (await store.listByOwner(ownerId)).filter(
        (connection) =>
          (connection.status === "active" || connection.status === "paused") &&
          (teamId === undefined || connection.teamId === teamId),
      );
      if (mine.length === 0) throw notFound();
      if (mine.length > 1)
        throw new SlackError({
          kind: "validation",
          operation: "session",
          hint: `The person is connected to ${mine.length} workspaces: say which one (teamId).`,
        });
      return sessionOf(await callers((mine[0] as SlackConnection).id));
    },
  };
}

// createSlack: the apps, the stores and what hangs from them. Sessions are always bound to ONE connection and to its owner.
import { patchConnection } from "./patch.ts";
import { createCallers, type Caller } from "./caller.ts";
import { createCredentialManager } from "./credentials.ts";
import { downloadFile, uploadFile, type DownloadedFile, type UploadInput } from "./files.ts";
import { SlackDeclarationError, SlackError } from "./errors.ts";
import {
  getConversation,
  getPerson,
  membersOf,
  type SlackConversation,
  type SlackPerson,
} from "./conversations.ts";
import { readAround, readThread, resolveMessageText, type ContextResult } from "./context.ts";
import {
  createListener,
  type DedupeStore,
  type DeliveredMessage,
  type Listener,
  type ListenerOptions,
  type ConnectionLostReason,
} from "./listener.ts";
import { defineListening } from "./listening.ts";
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
}

export interface ListenOptions {
  /** Called once per message with the audience. At least once: deduplicate on `deliveryId`. */
  onMessage: (message: DeliveredMessage) => Promise<void>;
  onDeliveryFailed?: (deliveryId: string, error: unknown) => void;
  onConnectionLost?: (
    connection: SlackConnection,
    reason: ConnectionLostReason,
  ) => Promise<void> | void;
  /** A socket was down: events may have been missed between `from` and `to`. Run a backfill of what is listened to. */
  /** A message was acknowledged and then dropped for a reason that may pass: backfill that conversation. Never carries the text. */
  onUndelivered?: ListenerOptions["onUndelivered"];
  onGap?: (gap: { appId: string; from: number; to: number }) => void;
  /** An app can no longer connect (Socket Mode off, app token refused). */
  onFatal?: (appId: string, reason: string) => void;
  dedupe?: DedupeStore;
  /** For tests: how a WebSocket is made. */
  createSocket?: (url: string) => SocketLike;
  random?: () => number;
}

export interface Listening {
  stop(): Promise<void>;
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
  download(file: SlackFileRef, options?: { maxBytes?: number }): Promise<DownloadedFile>;
  send(input: SendInput): Promise<Sent>;
  sendDirect(input: {
    userIds: readonly string[];
    text: string | Mrkdwn;
    threadTs?: string;
  }): Promise<Sent>;
  edit(input: {
    channel: string;
    ts: string;
    text: string | Mrkdwn;
    as?: "user" | "bot";
  }): Promise<Sent>;
  remove(input: { channel: string; ts: string; as?: "user" | "bot" }): Promise<void>;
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
    get(id: string): Promise<SlackConnection | null>;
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
  /** The session of a connection, only if `ownerId` owns it. */
  session(connectionId: string, ownerId: string): Promise<SlackSession>;
  /** The session of the owner's connection in a workspace; with one connection no workspace is needed. */
  sessionFor(ownerId: string, teamId?: string): Promise<SlackSession>;
}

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
    apps.set(app.appId, app);
  }
  const { store, states } = options;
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

  function sessionOf(caller: Caller): SlackSession {
    return {
      connection: caller.connection,
      conversation: (id, opts) => getConversation(caller, id, opts),
      person: (id) => getPerson(caller, id),
      members: (id) => membersOf(caller, id),
      read: (id, opts) => readConversation(caller, id, { now: transport.now, ...opts }),
      thread: (id, ts) => readThread(caller, id, ts),
      around: (id, ts, opts) => readAround(caller, id, ts, opts),
      resolveText: (text) => resolveMessageText(caller, text),
      permalink: (id, ts) => permalinkOf(caller, id, ts),
      download: (file, opts) => downloadFile(caller, file, hostOptions(opts)),
      send: (input) => sendMessage(caller, input),
      sendDirect: (input) => sendDirect(caller, input),
      edit: (input) => editMessage(caller, input),
      remove: (input) => deleteMessage(caller, input),
      react: (input) => reactToMessage(caller, input),
      upload: (input) => uploadFile(caller, input, hostOptions()),
      findOwnMessage: (input) => findOwnMessage(caller, input),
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
    const next = await patchConnection(store, id, change);
    if (!next) throw notFound();
    return next;
  }

  const listener = (listen: Pick<ListenOptions, "onMessage"> & Partial<ListenOptions>): Listener =>
    createListener({
      apps,
      store,
      transport,
      callers,
      onMessage: listen.onMessage,
      ...(listen.onDeliveryFailed ? { onDeliveryFailed: listen.onDeliveryFailed } : {}),
      ...(listen.onConnectionLost ? { onConnectionLost: listen.onConnectionLost } : {}),
      ...(listen.onUndelivered ? { onUndelivered: listen.onUndelivered } : {}),
      ...(listen.dedupe ? { dedupe: listen.dedupe } : {}),
      ...(options.log ? { log: options.log } : {}),
    });

  // The HTTP receiver shares one listener whose handler is set by `receive`. Before `listen` there is nothing to deliver to.
  let http: Listener | null = null;
  const unconfigured: Listener = {
    receive: async () => ({ status: "ignored" }),
    enqueue: () => undefined,
    idle: async () => undefined,
  };

  return {
    oauth,
    get listener() {
      return http ?? unconfigured;
    },
    async listen(listenOptions) {
      const shared = listener(listenOptions);
      http = shared;
      const runners = new Map<string, ReturnType<typeof createSocketRunner>>();
      for (const app of apps.values()) {
        runners.set(
          app.appId,
          createSocketRunner({
            app,
            transport,
            onEvent: (appId, payload) => shared.enqueue(appId, payload),
            ...(listenOptions.onGap ? { onGap: listenOptions.onGap } : {}),
            onFatal: (reason) => listenOptions.onFatal?.(app.appId, reason),
            ...(options.log ? { log: options.log } : {}),
            ...(listenOptions.createSocket ? { createSocket: listenOptions.createSocket } : {}),
            ...(listenOptions.random ? { random: listenOptions.random } : {}),
          }),
        );
      }
      await Promise.all([...runners.values()].map((runner) => runner.start()));
      return {
        stop: async () => {
          await Promise.all([...runners.values()].map((runner) => runner.stop()));
        },
        status: () =>
          Object.fromEntries([...runners].map(([appId, runner]) => [appId, runner.status()])),
      };
    },
    connections: {
      get: (id) => store.get(id),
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

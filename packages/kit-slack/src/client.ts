// createSlack: the apps, the stores and what hangs from them. Sessions are always bound to ONE connection and to its owner.
import { markNeedsReauth, patchConnection } from "./patch.ts";
import { connectionsOf, isNotMember, peopleIn, standingOf } from "./audience.ts";
import { createCallers, type Caller } from "./caller.ts";
import { createCredentialManager, resolveSecret } from "./credentials.ts";
import {
  downloadFile,
  fileInfo,
  uploadFile,
  type DownloadedFile,
  type UploadInput,
} from "./files.ts";
import { SlackDeclarationError, SlackError, isSlackError } from "./errors.ts";
import {
  getConversation,
  getPerson,
  listConversations,
  membersOf,
  namesOf,
  type ConversationsOptions,
  type ConversationsPage,
  type SlackConversation,
  type SlackPerson,
} from "./conversations.ts";
import { checkId, isOwnerId } from "./ids.ts";
import { readAround, readThread, resolveMessageText, type ContextResult } from "./context.ts";
import { createMemoryJournal } from "./memory.ts";
import {
  bounded,
  DEDUPE_METHODS,
  callbackFailure,
  JOURNAL_METHODS,
  STATES_METHODS,
  STORE_METHODS,
  runOf,
  within,
} from "./deadline.ts";
import {
  createListener,
  type DedupeStore,
  type Listener,
  type ListenerOptions,
} from "./listener.ts";
import { defineListening, listenRefusal } from "./listening.ts";
import { compareTs } from "./messages.ts";
import { createOAuth, type OAuth } from "./oauth.ts";
import { readConversation, type ReadOptions, type ReadResult } from "./reading.ts";
import { checkScopes, type ScopeCheck, CAPABILITY_OF_KIND } from "./scopes.ts";
import {
  deleteMessage,
  editMessage,
  createSettleBook,
  findOwnMessage,
  latestTs,
  permalinkOf,
  reactToMessage,
  sendDirect,
  sendMessage,
  type SendInput,
  type Sent,
} from "./send.ts";
import { createSocketRunner, type SocketLike, type SocketStatus } from "./socket.ts";
import {
  verifySlackRequest,
  type SlackRequestToVerify,
  type VerifiedSlackRequest,
} from "./signature.ts";
import type { Mrkdwn } from "./text.ts";
import type { ResolvedText } from "./text.ts";
import { createTransport, safeLog, type TransportOptions } from "./transport.ts";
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
   * A call to anything the project provides (the connection store, the journal, the OAuth state store, the dedupe store, a secret
   * given as a function, `fetch`) that takes longer than this has failed, in real time. A write that ran out of time is
   * `unknown_outcome`: it may have happened. Default 5000.
   */
  projectTimeoutMs?: number;
  /** How long a process whose token refresh was refused waits, in real time, for the tokens another process stored. Default 5000. */
  refreshWaitMs?: number;
  /**
   * The project's note of what was acknowledged and not yet delivered. The default lives in memory and survives nothing: with it,
   * a crash after the acknowledgement loses the message without a trace. Production gives one on its database.
   */
  journal?: DeliveryJournal;
}

export interface ListenOptions {
  /**
   * Called once per message with the audience. At least once: deduplicate on `deliveryId` (it is the same in every attempt). The
   * `signal` of the context is aborted when the attempt ran out of time, and the next attempt waits until this one has ended.
   */
  onMessage: ListenerOptions["onMessage"];
  /** Every callback may return a promise: it is awaited, with `callbackTimeoutMs`, and a failure of it never stops the kit. */
  onDeliveryFailed?: ListenerOptions["onDeliveryFailed"];
  /**
   * The connection is forgotten after this resolved; when it fails the connection stays and Slack sends the event again. A token
   * that stopped working (`needs_reauth`) keeps the connection: this is told at least once (again at the upkeep until taken, not
   * repeated once taken, and told again after a late refresh lifted it and it stopped again), and nothing is forgotten.
   */
  onConnectionLost?: ListenerOptions["onConnectionLost"];
  /**
   * A message was acknowledged and then not delivered (a failure of the store, of Slack, of the handler, a process that died).
   * Backfill. Never carries the text. A private conversation is named only to the people confirmed to be in it.
   */
  onUndelivered?: ListenerOptions["onUndelivered"];
  /** Somebody may no longer see a conversation (left, archived, converted to private), or its id changed. Call `recheckAudience`. */
  onAccessChanged?: ListenerOptions["onAccessChanged"];
  /**
   * A deletion arrived and its audience could not be established (who is in the conversation could not be read). It carries only
   * `{ appId, teamId, identity }`, and is called only when somebody of that workspace listens to that kind and channel. Use it to
   * remove a copy you already hold; never show it. It never reaches `onMessage`. A callback that fails leaves the journal entry for
   * the next upkeep.
   */
  onDeletionWithoutAudience?: ListenerOptions["onDeletionWithoutAudience"];
  /**
   * A socket was down, or envelopes were refused: events may have been missed between `from` and `to`. Run a backfill. `from` is
   * null when the kit cannot tell since when (the record of the last frame could not be read): backfill as far back as you need.
   */
  onGap?: (gap: {
    appId: string;
    teamId: string;
    from: number | null;
    to: number;
    /**
     * The connections of that app and workspace that were active and listening to something when the gap closed, each with its
     * owner: the ones to backfill for. Null when the store could not be read: backfill every connection of the app.
     */
    connections: { connectionId: string; ownerId: string }[] | null;
  }) => void | Promise<void>;
  /** An app can no longer connect (Socket Mode off, app token refused). */
  onFatal?: (appId: string, reason: string) => void | Promise<void>;
  dedupe?: DedupeStore;
  /**
   * False: no Socket Mode. The listener is configured for the HTTP route (`slack.listener.accept`) and nothing connects.
   * Default true.
   */
  socket?: boolean;
  /** Attempts of `onMessage` before it is given up (the message is then reported to `onDeliveryFailed`). Default 3. */
  deliveryAttempts?: number;
  /** A handler that takes longer than this has its signal aborted and the attempt failed. Default 30000. */
  handlerTimeoutMs?: number;
  /** After the abort, how long the handler is waited for before the delivery is given up. Default 5000. */
  handlerAbortGraceMs?: number;
  /** A callback that takes longer than this has failed. Default 10000. */
  callbackTimeoutMs?: number;
  /** How long a process holds what it is handling before another may take it over. Default 30000. */
  journalLeaseMs?: number;
  /** How often the lease is renewed and expired entries are taken over. Default a third of the lease; 0: never by itself. */
  maintainEveryMs?: number;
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
   * in the journal and is reported through `onUndelivered` (`recovered`) at the next start.
   */
  stop(options?: { timeoutMs?: number }): Promise<{ unfinished: number }>;
  status(): Record<string, SocketStatus>;
}

export interface SlackSession {
  readonly connection: SlackConnection;
  conversation(channelId: string, options?: { checkGuests?: boolean }): Promise<SlackConversation>;
  person(userId: string): Promise<SlackPerson>;
  /**
   * The conversations the person's own token sees (channel data, never a message), so the person can CHOOSE what to hear: it works
   * before any listening exists and is not limited by it. A paused or revoked connection reads nothing (`forbidden`). One call
   * reads up to `maxPages` pages; go on from `nextCursor`. A page that failed is in `cuts` and `complete` is false.
   */
  conversations(options?: ConversationsOptions): Promise<ConversationsPage>;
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
  /**
   * Downloads a file by its id. Slack is asked about the file with the person's own token, the file is judged against the
   * conversations Slack says it was shared in (they must be readable under the listening), and the address used is the one Slack
   * answered: nothing about the file, its address or its conversation is taken from the caller.
   */
  download(
    file: string | Pick<SlackFileRef, "id">,
    options?: { maxBytes?: number },
  ): Promise<DownloadedFile>;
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
  /**
   * The newest message of a conversation (or thread) by Slack's clock, read BEFORE a send so that `findOwnMessage` can tell this
   * send from an earlier identical one. `0.000000` when there is none.
   */
  latestTs: (input: { channel: string; threadTs?: string }) => Promise<string>;
  /** Looks for a message this connection sent after `afterTs` (from `latestTs`), to settle an `unknown_outcome`. */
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
  /**
   * For the HTTP receiver: checks the signature of a request with the signing secret of THIS app (never another's, never an empty
   * one) and answers the app it confirmed with the payload it carried. A payload that names another app is refused. Take the app
   * for `listener.accept` from the answer.
   */
  verifyRequest(
    appId: string,
    request: SlackRequestToVerify,
    options?: { now?: () => number },
  ): Promise<VerifiedSlackRequest>;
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
  // Everything the project provides answers within one deadline, set here once: no call site has to remember it.
  const deadlineMs = options.projectTimeoutMs ?? 5_000;
  // The end of the listening run: a stop aborts it, and every call to the project and to Slack that the RUN made and was waiting
  // for ends at once, its timer gone and its late answer swallowed; nothing new is started for the run until the next start. A call
  // the project makes through the public API carries no signal, so it behaves the same before, during and after a stop.
  const halt = () => runOf.getStore();
  const secretOf = <T extends string | (() => string | Promise<string>)>(value: T): T =>
    (typeof value === "function"
      ? () => within(value, deadlineMs, "secret", "unavailable", halt())
      : value) as T;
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
    apps.set(app.appId, {
      ...app,
      clientSecret: secretOf(app.clientSecret),
      appToken: secretOf(app.appToken),
      ...(app.signingSecret !== undefined ? { signingSecret: secretOf(app.signingSecret) } : {}),
    });
  }
  const store = bounded(options.store, STORE_METHODS, deadlineMs, "store", halt);
  const states = bounded(options.states, STATES_METHODS, deadlineMs, "states", halt);
  const journal = bounded(
    options.journal ?? createMemoryJournal(options.now ? { now: options.now } : {}),
    JOURNAL_METHODS,
    deadlineMs,
    "journal",
    // Giving back what is in hand is what a stop does last: it is not abandoned by the stop.
    (method) => (method === "release" ? undefined : halt()),
  );
  const transport = createTransport({ ...options, stop: halt });
  // Told once, when a token stopped working; `listen` says where.
  let connectionLost: ((connection: SlackConnection) => void) | null = null;
  const needsReauth = (id: string) =>
    markNeedsReauth(store, id, (connection) => connectionLost?.(connection));
  // Whatever the project's logger does, it never reaches delivery, the journal, the acknowledgement or a reconnection.
  const log = safeLog(options.log);
  const credentials = createCredentialManager({
    store,
    apps,
    transport,
    needsReauth,
    ...(options.refreshWaitMs !== undefined ? { winnerWaitMs: options.refreshWaitMs } : {}),
  });
  const callers = createCallers({ store, apps, transport, credentials, needsReauth, log });
  const oauth = createOAuth({
    apps,
    store,
    states,
    transport,
    held: credentials.held,
    forget: credentials.forget,
    quiesce: credentials.quiesce,
    ...(log ? { log } : {}),
  });
  const settleBook = createSettleBook(transport.now);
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
      hint: "This connection is paused or does not listen to that conversation.",
    });

  /**
   * The owner's decision applies to every read, not only to delivery: a paused connection reads nothing, and a conversation outside
   * the listening (kind, channels, exclusions, direct peers) is not read. It judges the connection as it is stored NOW, by the same
   * rule as a delivery: for a private channel or a direct conversation the person must be in the list of who is in it, read now.
   */
  async function judge(
    caller: Caller,
    channelId: string,
    operation: string,
  ): Promise<{ info: SlackConversation; people: readonly string[] | null }> {
    const first = await store.get(caller.connection.id);
    // The cheap part of the listening first (status, exclusions): a paused connection or an excluded conversation is not even asked about.
    if (!first || listenRefusal(first, { id: channelId, kind: null }) !== null)
      throw refused(operation);
    const info = await getConversation(caller, channelId);
    const judged = { id: info.id, kind: info.kind, names: namesOf(info) };
    if (listenRefusal(first, judged) !== null) throw refused(operation);
    const people =
      info.kind === "public_channel"
        ? null
        : await peopleIn({ callers: async () => caller, candidates: [first], channelId: info.id });
    // What the owner decided while Slack was being asked counts: the connection is read again and judged again.
    const current = await store.get(caller.connection.id);
    if (!current || standingOf(current, judged, people) !== "in") throw refused(operation);
    return { info, people };
  }

  /** A conversation the connection may read now (its listening, its status, who is in it). */
  async function readable(
    caller: Caller,
    channelId: string,
    operation: string,
  ): Promise<SlackConversation> {
    return (await judge(caller, channelId, operation)).info;
  }

  async function active(caller: Caller, operation: string, hearsSomething = false): Promise<void> {
    const current = await store.get(caller.connection.id);
    if (!current || current.status !== "active") throw refused(operation);
    // A lookup that is about what the person hears is not made for a connection that hears nothing.
    if (hearsSomething && current.listening.kinds.length === 0) throw refused(operation);
  }

  /**
   * What a read must check again, each time, against the connection as it is stored now: its status, its listening (kind,
   * channels, exclusions) and, for a direct conversation with chosen peers, the people who were in it when it was judged.
   */
  function stillReadable(
    caller: Caller,
    operation: string,
    judged: { info: SlackConversation; people: readonly string[] | null },
  ): () => Promise<void> {
    const conversation = {
      id: judged.info.id,
      kind: judged.info.kind,
      names: namesOf(judged.info),
    };
    return async () => {
      const current = await store.get(caller.connection.id);
      if (!current || standingOf(current, conversation, judged.people) !== "in")
        throw refused(operation);
    };
  }

  /**
   * A read of a conversation that may be read. The owner's decision is judged before EVERY call to Slack the read makes (each
   * page) and once more before the result is handed over, so a pause or a new listening that comes in the middle of a read ends it
   * with nothing returned, and no further page is asked.
   */
  async function reading<T>(
    caller: Caller,
    channelId: string,
    operation: string,
    run: (scoped: Caller, info: SlackConversation) => Promise<T>,
  ): Promise<T> {
    const judged = await judge(caller, channelId, operation);
    const check = stillReadable(caller, operation, judged);
    const scoped: Caller = {
      ...caller,
      async call(method, params, access) {
        if (access === "read") await check();
        return caller.call(method, params, access);
      },
    };
    const result = await run(scoped, judged.info);
    await check();
    return result;
  }

  function sessionOf(caller: Caller): SlackSession {
    return {
      connection: caller.connection,
      conversation: (id, opts) =>
        reading(caller, id, "conversation", (scoped, info) =>
          opts?.checkGuests ? getConversation(scoped, id, opts) : Promise.resolve(info),
        ),
      async person(id) {
        checkId(id, "a person");
        await active(caller, "person", true);
        return getPerson(caller, id);
      },
      async conversations(opts) {
        // The owner's pause binds this read, not the listening: it is how the listening is chosen. Judged before every page and once
        // more before the result is handed over.
        const gated: Caller = {
          ...caller,
          async call(method, params, access) {
            await active(caller, "conversations");
            return caller.call(method, params, access);
          },
        };
        const page = await listConversations(gated, opts);
        await active(caller, "conversations");
        return page;
      },
      members: (id) => reading(caller, id, "members", (scoped) => membersOf(scoped, id)),
      read: (id, opts) =>
        reading(caller, id, "read", (scoped) => readConversation(scoped, id, opts)),
      thread: (id, ts) => reading(caller, id, "thread", (scoped) => readThread(scoped, id, ts)),
      around: (id, ts, opts) =>
        reading(caller, id, "around", (scoped) => readAround(scoped, id, ts, opts)),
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
      permalink: (id, ts) =>
        reading(caller, id, "permalink", (scoped) => permalinkOf(scoped, id, ts)),
      async download(file, opts) {
        await active(caller, "download", true);
        const found = await fileInfo(caller, typeof file === "string" ? file : file.id);
        // The file is judged against the conversations Slack says it is in for this person, never against what a caller declared.
        let allowed: Awaited<ReturnType<typeof judge>> | null = null;
        for (const channelId of found.conversations) {
          allowed = await judge(caller, channelId, "download").catch((error: unknown) => {
            if (isSlackError(error, "forbidden") || isSlackError(error, "not_found")) return null;
            throw error;
          });
          if (allowed) break;
        }
        if (!allowed) throw refused("download");
        const judgedAgain = stillReadable(caller, "download", allowed);
        const downloaded = await downloadFile(caller, found.file, {
          ...hostOptions(opts),
          beforeRetry: judgedAgain,
        });
        // The decision of the owner is judged again once the bytes arrived: a pause or a new choice made meanwhile hands nothing over.
        await judgedAgain();
        return downloaded;
      },
      async send(input) {
        const startedAt = transport.now();
        try {
          return await sendMessage(caller, input);
        } catch (error) {
          if (isSlackError(error, "unknown_outcome"))
            settleBook.remember(caller.connection.id, input, startedAt);
          throw error;
        }
      },
      sendDirect: (input) => sendDirect(caller, input),
      edit: (input) => editMessage(caller, input),
      remove: (input) => deleteMessage(caller, input),
      react: (input) => reactToMessage(caller, input),
      upload: (input) => uploadFile(caller, input, hostOptions()),
      latestTs: (input) =>
        reading(caller, input.channel, "latestTs", (scoped) => latestTs(scoped, input)),
      async findOwnMessage(input) {
        // A send whose outcome is unknown may be settled where the listening does not reach: only that message is looked for, and
        // only while the connection is active (a pause binds this read too).
        const from = settleBook.from(caller.connection.id, input);
        let result;
        if (from === null)
          result = await reading(caller, input.channel, "findOwnMessage", (scoped) =>
            findOwnMessage(scoped, input),
          );
        else {
          await active(caller, "findOwnMessage");
          const gated: Caller = {
            ...caller,
            async call(method, params, access) {
              await active(caller, "findOwnMessage");
              return caller.call(method, params, access);
            },
          };
          const afterTs = compareTs(input.afterTs, from) > 0 ? input.afterTs : from;
          result = await findOwnMessage(gated, { ...input, afterTs });
          await active(caller, "findOwnMessage");
        }
        if (result.status === "found") settleBook.settle(caller.connection.id, input);
        return result;
      },
    };
  }

  /** Whatever a store hands back is checked here: a record of another person is never taken for this person's. */
  const ownedBy = (
    connection: SlackConnection | null,
    ownerId: string,
  ): connection is SlackConnection =>
    connection !== null && isOwnerId(ownerId) && connection.ownerId === ownerId;

  async function owned(id: string, ownerId: string): Promise<SlackConnection> {
    const connection = await store.get(id);
    if (!ownedBy(connection, ownerId) || connection.id !== id) throw notFound();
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

  // What the listener does is the run's, whoever calls it (the socket, the upkeep, or the project's own web route). Each listener has
  // its own run: the end of one never reaches another, and a repeated stop ends the same run again.
  const listener = (listen: ListenOptions) => {
    let mine = new AbortController();
    const inRun = <T>(work: () => T): T => runOf.run(mine.signal, work);
    const base = createListener({ ...optionsOf(listen), onEnd: () => mine.abort() });
    return {
      ...base,
      inRun,
      accept: (appId, payload) => inRun(() => base.accept(appId, payload)),
      receive: (appId, payload) => inRun(() => base.receive(appId, payload)),
      maintain: () => inRun(() => base.maintain()),
      start: () => {
        if (mine.signal.aborted) mine = new AbortController();
        return inRun(() => base.start());
      },
    } as typeof base & { inRun: typeof inRun };
  };
  const optionsOf = (listen: ListenOptions): ListenerOptions => ({
    apps,
    store,
    transport,
    callers,
    userToken: credentials.userToken,
    needsReauth,
    journal,
    onMessage: listen.onMessage,
    ...(listen.onDeliveryFailed ? { onDeliveryFailed: listen.onDeliveryFailed } : {}),
    ...(listen.onConnectionLost ? { onConnectionLost: listen.onConnectionLost } : {}),
    ...(listen.onUndelivered ? { onUndelivered: listen.onUndelivered } : {}),
    ...(listen.onAccessChanged ? { onAccessChanged: listen.onAccessChanged } : {}),
    ...(listen.onDeletionWithoutAudience
      ? { onDeletionWithoutAudience: listen.onDeletionWithoutAudience }
      : {}),
    ...(listen.dedupe
      ? { dedupe: bounded(listen.dedupe, DEDUPE_METHODS, deadlineMs, "dedupe", halt) }
      : {}),
    ...(listen.deliveryAttempts !== undefined ? { deliveryAttempts: listen.deliveryAttempts } : {}),
    ...(listen.handlerTimeoutMs !== undefined ? { handlerTimeoutMs: listen.handlerTimeoutMs } : {}),
    ...(listen.handlerAbortGraceMs !== undefined
      ? { handlerAbortGraceMs: listen.handlerAbortGraceMs }
      : {}),
    ...(listen.callbackTimeoutMs !== undefined
      ? { callbackTimeoutMs: listen.callbackTimeoutMs }
      : {}),
    ...(listen.journalLeaseMs !== undefined ? { journalLeaseMs: listen.journalLeaseMs } : {}),
    ...(listen.maintainEveryMs !== undefined ? { maintainEveryMs: listen.maintainEveryMs } : {}),
    ...(listen.concurrency !== undefined ? { concurrency: listen.concurrency } : {}),
    ...(listen.queueMax !== undefined ? { queueMax: listen.queueMax } : {}),
    ...(log ? { log } : {}),
  });

  // The HTTP receiver shares one listener whose handler is set by `listen`. Before it there is nothing to deliver to: nothing
  // is accepted, so Slack's own retry covers the start.
  let http: Listener | null = null;
  const unconfigured: Listener = {
    receive: async () => ({ status: "ignored" }),
    accept: async () => false,
    idle: async () => undefined,
    drain: async () => ({ unfinished: 0 }),
    maintain: async () => ({ recovered: 0 }),
    start: async () => undefined,
  };

  return {
    oauth,
    get listener() {
      return http ?? unconfigured;
    },
    async listen(listenOptions) {
      const shared = listener(listenOptions);
      http = shared;
      // What a process that is gone left in the journal is taken over from the start on, in the background: the sockets do not wait for it.
      void shared.start().catch(() => undefined);
      const runners = new Map<string, ReturnType<typeof createSocketRunner>>();
      // A stop ends every wait of this listen, so no retry and no deadline is left behind it.
      const stopping = new AbortController();
      // A callback of the project is awaited with a deadline and its failure never reaches the process.
      const callProject = (name: string, call: () => void | Promise<void> | undefined) => {
        void within(
          call,
          listenOptions.callbackTimeoutMs ?? 10_000,
          name,
          "unavailable",
          stopping.signal,
        ).catch((error: unknown) =>
          log?.({
            event: "callback_failed",
            name,
            reason: callbackFailure(error, stopping.signal),
          }),
        );
      };
      /**
       * Calls `onGap` until the project takes it (it may reject or be late), waiting longer each time; always tried once. True when
       * taken; false when the listen stopped first, and then nothing is lost: the next start reports the gap again (at least once).
       */
      const gapTaken = async (call: () => void | Promise<void>) => {
        const base = listenOptions.baseBackoffMs ?? 500;
        const ceiling = listenOptions.maxBackoffMs ?? 30_000;
        for (let attempt = 0; ; attempt++) {
          try {
            await within(
              call,
              listenOptions.callbackTimeoutMs ?? 10_000,
              "onGap",
              "unavailable",
              stopping.signal,
            );
            return true;
          } catch (error) {
            const reason = callbackFailure(error, stopping.signal);
            log?.({ event: "callback_failed", name: "onGap", reason });
          }
          if (stopping.signal.aborted) return false;
          const step = Math.min(ceiling, base * 2 ** Math.min(attempt, 16));
          const delay = Math.floor(step / 2 + (listenOptions.random ?? Math.random)() * (step / 2));
          await new Promise<void>((resolve) => {
            const timer = setTimeout(resolve, delay);
            stopping.signal.addEventListener(
              "abort",
              () => {
                clearTimeout(timer);
                resolve();
              },
              { once: true },
            );
          });
          if (stopping.signal.aborted) return false;
        }
      };
      connectionLost = (connection) => void shared.lost(connection);
      if (listenOptions.socket !== false) {
        for (const app of apps.values()) {
          let lastFrameAt: number | null = null;
          let lastFrameKnown = true;
          try {
            lastFrameAt = await journal.lastFrame(app.appId);
          } catch {
            // Without the record there is no telling since when events were missed: the gap is reported with no start.
            lastFrameKnown = false;
            log?.({ event: "journal_last_frame_failed", appId: app.appId });
          }
          // Gaps the project has not taken yet, delivered one after the other: while any is owed the last frame stays where it was,
          // so a process that dies meanwhile still starts the next run from before the hole.
          let gapsOwed = 0;
          let gapTurn: Promise<unknown> = Promise.resolve();
          runners.set(
            app.appId,
            createSocketRunner({
              app,
              transport,
              accept: (appId, payload) => shared.accept(appId, payload),
              lastFrameAt,
              lastFrameKnown,
              onFrame: (at) => {
                if (gapsOwed === 0)
                  void Promise.resolve()
                    .then(() => shared.inRun(() => journal.saveLastFrame(app.appId, at)))
                    .catch(() => {
                      log?.({ event: "journal_last_frame_failed", appId: app.appId });
                    });
              },
              ...(listenOptions.onGap
                ? {
                    onGap: (gap) => {
                      gapsOwed++;
                      gapTurn = gapTurn.then(async () => {
                        const taken = await gapTaken(async () =>
                          listenOptions.onGap?.({
                            ...gap,
                            teamId: app.teamId,
                            connections: await shared
                              .inRun(() => connectionsOf(store, app))
                              .then(
                                (found) =>
                                  found
                                    .filter(
                                      (connection) =>
                                        connection.status === "active" &&
                                        connection.listening.kinds.length > 0,
                                    )
                                    .map(({ id, ownerId }) => ({ connectionId: id, ownerId })),
                                () => null,
                              ),
                          }),
                        );
                        if (taken) gapsOwed--;
                      });
                    },
                  }
                : {}),
              onFatal: (reason) =>
                callProject("onFatal", () => listenOptions.onFatal?.(app.appId, reason)),
              ...(log ? { log } : {}),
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
        await Promise.all(
          [...runners.values()].map((runner) => shared.inRun(() => runner.start())),
        );
      }
      return {
        stop: async (stopOptions = {}) => {
          stopping.abort();
          await Promise.all([...runners.values()].map((runner) => runner.stop()));
          return shared.inRun(() => shared.drain(stopOptions.timeoutMs ?? 10_000));
        },
        status: () =>
          Object.fromEntries([...runners].map(([appId, runner]) => [appId, runner.status()])),
      };
    },
    connections: {
      get: (id, ownerId) => owned(id, ownerId),
      async listByOwner(ownerId) {
        if (!isOwnerId(ownerId)) throw notFound();
        return (await store.listByOwner(ownerId)).filter((connection) =>
          ownedBy(connection, ownerId),
        );
      },
      async setListening(id, ownerId, listening) {
        const declared = defineListening(listening);
        const current = await owned(id, ownerId);
        // The names of the excluded channels, read with the person's own token: an id that changes without its event is then still
        // recognized. A channel that cannot be read stays excluded by id only (see the README).
        const excludedNames: string[] = [];
        // A paused connection reads nothing, not even this: its excluded channels stay excluded by id until it is set again.
        if (
          declared.excludeChannels &&
          declared.excludeChannels.length > 0 &&
          current.status === "active"
        ) {
          const caller = await callers(id).catch(() => null);
          if (caller)
            for (const channelId of declared.excludeChannels)
              try {
                excludedNames.push(...namesOf(await getConversation(caller, channelId)));
              } catch {
                /* excluded by id only */
              }
        }
        const connection = await update(id, ownerId, (current) => ({
          ...current,
          listening: {
            ...declared,
            ...(excludedNames.length > 0 ? { excludedNames: [...new Set(excludedNames)] } : {}),
          },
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
      const asked: { connection: SlackConnection; info: SlackConversation }[] = [];
      const connections = await connectionsOf(store, app);
      for (const connection of connections) {
        // The owner's decision is judged before Slack is asked anything: a paused connection, an excluded or unchosen conversation
        // is "cannot see" without a call.
        if (listenRefusal(connection, { id: input.channelId, kind: null }) !== null) {
          cannotSee.push(connection.id);
          continue;
        }
        try {
          // Slack answers a conversation the person cannot see with not_found: an answer is the proof of being able to see it. This
          // is a question about now, so nothing asked earlier is reused.
          asked.push({
            connection,
            info: await getConversation(await callers(connection.id), input.channelId),
          });
        } catch (error) {
          if (isNotMember(error)) cannotSee.push(connection.id);
          else unknown.push(connection.id);
        }
      }
      // Who is in a private conversation is read once, now, and each person is judged by the same rule as a delivery.
      const people = asked.some(({ info }) => info.kind !== "public_channel")
        ? await peopleIn({
            callers,
            candidates: asked.map(({ connection }) => connection),
            channelId: input.channelId,
          })
        : null;
      for (const { connection, info } of asked) {
        const standing = standingOf(
          connection,
          { id: info.id, kind: info.kind, names: namesOf(info) },
          people,
        );
        if (standing === "in") canSee.push(connection.id);
        else if (standing === "membership_unverified") unknown.push(connection.id);
        else cannotSee.push(connection.id);
      }
      return { canSee, cannotSee, unknown };
    },
    async verifyRequest(appId, request, verifyOptions = {}) {
      const app = apps.get(appId);
      if (!app) return { valid: false, reason: "unknown_app" };
      let secret = "";
      try {
        secret = app.signingSecret === undefined ? "" : await resolveSecret(app.signingSecret);
      } catch {
        secret = "";
      }
      const verdict = verifySlackRequest(request, secret, verifyOptions);
      if (!verdict.valid) return verdict;
      let payload: unknown;
      try {
        payload = JSON.parse(request.body);
      } catch {
        return { valid: false, reason: "bad_body" };
      }
      const named =
        typeof payload === "object" && payload !== null
          ? (payload as { api_app_id?: unknown }).api_app_id
          : undefined;
      if (named !== undefined && named !== appId) return { valid: false, reason: "wrong_app" };
      return { valid: true, appId, payload };
    },
    async session(connectionId, ownerId) {
      // The same answer for "not yours" and "not there": a connection of another person is not even confirmed to exist.
      await owned(connectionId, ownerId);
      return sessionOf(await callers(connectionId));
    },
    async sessionFor(ownerId, teamId) {
      if (!isOwnerId(ownerId)) throw notFound();
      const mine = (await store.listByOwner(ownerId)).filter(
        (connection) =>
          ownedBy(connection, ownerId) &&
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

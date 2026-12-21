// From an Events API payload to the project: who may see it, who chose to hear it, once, with an audience on every message, and
// nothing lost without the project being told. An envelope is accepted only after the project's journal holds its identity; what
// happens after that ends in one of three ways: delivered, dropped for a final reason, or reported through `onUndelivered`.
import {
  audienceOf,
  connectionsOf,
  fetchAuthorizations,
  isNotMember,
  peopleIn,
  standingOf,
  type DropReason,
  type Standing,
} from "./audience.ts";
import type { Caller } from "./caller.ts";
import { getConversation, namesOf } from "./conversations.ts";
import { isSlackError } from "./errors.ts";
import {
  parseEvent,
  type AccessReason,
  type MessageChange,
  type ParsedAccessEvent,
  type ParsedLifecycleEvent,
  type ParsedMessageEvent,
} from "./events.ts";
import { DeadlineError, callbackFailure, outside, within } from "./deadline.ts";
import { listenRefusal } from "./listening.ts";
import { compareTs, type SlackMessage } from "./messages.ts";
import { patchConnection } from "./patch.ts";
import { limiterKeyOf } from "./credentials.ts";
import type { Transport } from "./transport.ts";
import type {
  ConnectionStore,
  ConversationKind,
  DeliveryJournal,
  DeliveryJournalEntry,
  SlackAppConfig,
  SlackConnection,
  SlackLogger,
} from "./types.ts";

/** What the project receives. Delivered at least once: the same `deliveryId` may arrive again, and means the same thing. */
export interface DeliveredMessage {
  /** Stable for the same thing that happened, across repeats and restarts. Deduplicate on it. */
  deliveryId: string;
  change: MessageChange;
  appId: string;
  teamId: string;
  /**
   * `channelId` and `ts` name the message inside ONE workspace. Whether the same shared-channel message has the same pair when
   * it reaches two apps in two workspaces is not confirmed by the documentation: do not merge copies across workspaces on it
   * without checking with a real workspace.
   */
  identity: { channelId: string; ts: string };
  conversation: { id: string; kind: ConversationKind | null };
  /** The message as it is now. Null for a deletion. */
  message: SlackMessage | null;
  /**
   * Slack's own clock for this event (`event_ts`). Events of one message can arrive out of order: order them by `change`
   * (created, edited, deleted) and edits among themselves by `eventTs`, never by arrival. `message.editedTs` has whole seconds,
   * and the `eventTs` of an edit or deletion can be lower than that of a creation in the same second. The kit itself drops a
   * creation or an edit that arrives after the deletion or a newer edit it already delivered (in memory: it does not survive a
   * restart).
   */
  eventTs: string | null;
  /** The connections that may see it AND chose to hear it. Never wider than that. */
  visibleTo: string[];
  isExternallyShared: boolean;
  eventId: string | null;
}

/**
 * A deletion whose audience could not be established (who is in the conversation could not be read, or the kind is not known). It
 * carries the identity and nothing else. Use it only to remove a copy the project already holds: never show it, never store it.
 */
export interface DeletionWithoutAudience {
  appId: string;
  teamId: string;
  identity: { channelId: string; ts: string };
}

/** What `onMessage` is given besides the message. */
export interface DeliveryContext {
  /** Aborted when the attempt ran out of time: stop working. The same delivery is not started again while this one still runs. */
  signal: AbortSignal;
  /** 1 for the first try. The `deliveryId` is the same in every attempt. */
  attempt: number;
}

export type ReceiveOutcome =
  | { status: "delivered"; deliveryId: string; visibleTo: string[] }
  | { status: "dropped"; reason: DropReason | "deleted_already" | "stale_edit" }
  | { status: "duplicate" }
  | { status: "ignored" }
  | { status: "failed"; deliveryId: string };

/** `needs_reauth`: the token stopped working. The connection is kept (the person connects again); the others forget it. */
export type ConnectionLostReason = "tokens_revoked" | "app_uninstalled" | "needs_reauth";

/**
 * Why an acknowledged message did not reach the project: Slack will not send it again, so backfill. `recovered` is an entry whose
 * process died, hung or stopped before it finished. `handlers_stuck` is a message that waited for a place while handlers that never
 * ended held all of them (see `concurrency`): it was never started.
 */
export type UndeliveredReason = DropReason | "error" | "recovered" | "handlers_stuck";

export interface Undelivered {
  appId: string;
  teamId: string;
  /** Whether it was a new message, an edit or a deletion: an edit or a deletion is not found by reading the conversation again. */
  change: MessageChange;
  /**
   * Where to backfill, said only for a conversation somebody who listens to it is confirmed to be in (a private one is not named
   * to the project otherwise). Null: nobody could be confirmed in the conversation, so nothing identifies it: backfill what the
   * connections in `connectionIds` listen to.
   */
  identity: { channelId: string; ts: string } | null;
  /**
   * The `ts` of the message the event is about, Slack's clock for the event (`event_ts`) and the event's own id, said only where
   * `identity` is said or the conversation is a public channel. Null when nobody could be confirmed in a conversation that may be
   * private: those are private data of it, and a person who may not be in it is told none of them. A creation notice and a
   * deletion notice of the same message share `messageTs`, and `eventTs` orders them, so a recovered creation is never shown after
   * its deletion (for the people confirmed in the conversation).
   */
  messageTs: string | null;
  eventTs: string | null;
  eventId: string | null;
  /**
   * The connections to backfill for, each with the owner it belongs to (no lookup needed), never somebody who is not in the
   * conversation. `ownerId` is null only for a connection the store could not be read for at that moment.
   */
  connections: { connectionId: string; ownerId: string | null }[];
  reason: UndeliveredReason;
}

/**
 * Somebody may no longer see a conversation, or its id changed. Ask `recheckAudience` who still can. An event that names no person
 * is told only when it is about a public channel or somebody who listens to the conversation is confirmed to be in it.
 */
export interface AccessChanged {
  appId: string;
  teamId: string;
  channelId: string;
  reason: AccessReason;
  /** Who left, when the event says. */
  userId: string | null;
  /**
   * The connections of that person, whatever their status and listening (a paused connection that left must not show its old copy
   * once resumed), each with the owner to tell, and nobody else's. Null when the event names no person: everybody who heard the
   * conversation may have lost it, so recheck.
   */
  affected: { connectionId: string; ownerId: string }[] | null;
  /** For `channel_id_changed`: the new id (the listening of every connection was updated to follow it). */
  newChannelId?: string;
}

export interface DedupeStore {
  /** True when the key was free and is now taken; false when it was already taken. */
  claim(key: string): Promise<boolean>;
  release(key: string): Promise<void>;
}

/** Remembers keys for a while, bounded: enough to absorb a repeat, not a store of record. */
export function createMemoryDedupe(
  options: { max?: number; ttlMs?: number; now?: () => number } = {},
): DedupeStore {
  const max = options.max ?? 50_000;
  const ttlMs = options.ttlMs ?? 6 * 60 * 60_000;
  const now = options.now ?? Date.now;
  const seen = new Map<string, number>();
  return {
    async claim(key) {
      const at = now();
      const previous = seen.get(key);
      if (previous !== undefined && at - previous < ttlMs) return false;
      seen.delete(key);
      seen.set(key, at);
      while (seen.size > max) {
        const oldest = seen.keys().next();
        if (oldest.done) break;
        seen.delete(oldest.value);
      }
      return true;
    },
    async release(key) {
      seen.delete(key);
    },
  };
}

/** A callback of the project may return a promise: it is awaited, with a deadline, and its failure is never a crash. */
type Callback<Args extends unknown[]> = (...args: Args) => void | Promise<void>;

export interface ListenerOptions {
  /** Called when its drain ended, after giving back what was in hand (see `createSlack`). */
  onEnd?: () => void;
  apps: ReadonlyMap<string, SlackAppConfig>;
  store: ConnectionStore;
  transport: Transport;
  callers: (connectionId: string) => Promise<Caller>;
  /** The user token of a connection, refreshed when it is expired. */
  userToken: (connectionId: string) => Promise<string>;
  /** Marks a connection `needs_reauth` (never one that is paused or revoked) and tells the project once. */
  needsReauth: (connectionId: string) => Promise<void>;
  journal: DeliveryJournal;
  /** Called once per message with the audience. A rejection, a timeout or an abort is retried, then reported to `onDeliveryFailed`. */
  onMessage: (message: DeliveredMessage, context: DeliveryContext) => void | Promise<void>;
  onDeliveryFailed?: Callback<[deliveryId: string, error: unknown]>;
  /**
   * A connection whose tokens Slack revoked (or whose app was uninstalled) is forgotten once this resolved: when it fails the
   * connection is kept and Slack sends the event again. A connection whose token stopped working (`needs_reauth`) is kept, and this
   * is called when it stopped, and again at every upkeep until the project takes it (and after a restart, for each connection still
   * waiting): at least once, so handle it twice.
   */
  onConnectionLost?: Callback<[connection: SlackConnection, reason: ConnectionLostReason]>;
  /** An acknowledged message that did not reach the project, and why. Never carries the text. */
  onUndelivered?: Callback<[drop: Undelivered]>;
  onAccessChanged?: Callback<[change: AccessChanged]>;
  /**
   * A deletion arrived and its audience could not be established. Called only when at least one connection of the workspace listens
   * to that kind and channel, and never for a private conversation Slack said nobody who listens is in. Remove a copy you already
   * hold, never show it. At least once: a callback that fails leaves the journal entry, and every upkeep calls it again until the
   * project takes it (the same deletion may arrive more than once: removing twice must be harmless).
   */
  onDeletionWithoutAudience?: Callback<[deletion: DeletionWithoutAudience]>;
  dedupe?: DedupeStore;
  /** Fixed keys only: reason, app, team, event id. Never a text, a file URL, a token or the id of a conversation. */
  log?: SlackLogger;
  /** Attempts of `onMessage` before the delivery is given up (the backfill then closes the gap). Default 3. */
  deliveryAttempts?: number;
  /** A handler that takes longer than this has its signal aborted and fails the attempt. Default 30000. */
  handlerTimeoutMs?: number;
  /** After the abort, how long the handler is waited for before the delivery is given up. Default 5000. */
  handlerAbortGraceMs?: number;
  /** A callback of the project that takes longer than this has failed. Default 10000. */
  callbackTimeoutMs?: number;
  /** How long a process holds the entries it handles before another may take them over. Default 30000. */
  journalLeaseMs?: number;
  /** How often the lease is renewed and expired entries are taken over. Default a third of the lease; 0: only `maintain()`. */
  maintainEveryMs?: number;
  /** Messages handled at the same time. Default 16. */
  concurrency?: number;
  /** Messages waiting for a place; beyond it an envelope is not accepted (so not acknowledged). Default 1000. */
  queueMax?: number;
}

export interface Listener {
  /** Processes one payload to the end, with no journal. Use it in tests and where the caller can wait. */
  receive(appId: string, payload: unknown): Promise<ReceiveOutcome>;
  /**
   * For HTTP and for the socket: writes the identity of a message event into the journal and queues it. True means "in hand":
   * answer Slack 200 (or acknowledge the envelope). False means it could not be taken (journal failure or delay, a full queue):
   * answer a failure, so Slack sends it again. Events that are not messages are applied before the answer.
   */
  accept(appId: string, payload: unknown): Promise<boolean>;
  /** Resolves when nothing is queued or running. */
  idle(): Promise<void>;
  /**
   * Waits for what is queued or running up to `timeoutMs`, stops taking work, hands the journal back what was not finished (another
   * process takes it over at once) and says how much that was.
   */
  drain(timeoutMs: number): Promise<{ unfinished: number }>;
  /**
   * One round of upkeep: renews the lease of what this process is handling, settles what could not be settled, and takes over every
   * entry whose process let its lease end (died, hung, stopped), reporting it through `onUndelivered`. Runs by itself at the
   * interval of `maintainEveryMs`, and once at the start.
   */
  maintain(): Promise<{ recovered: number }>;
  /** Does the first round of upkeep and starts the periodic one. */
  start(): Promise<void>;
}

/** Reasons that may pass: another delivery of the same event may find Slack able to answer. */
const TRANSIENT_DROPS = new Set<DropReason>(["visibility_unknown", "membership_unverified"]);

const STATE_MAX = 50_000;

interface Pending {
  appId: string;
  teamId: string;
  channelId: string;
  ts: string;
  eventId: string | null;
  eventTs: string | null;
  change: MessageChange;
  kind: ConversationKind | null;
  connectionIds: string[];
}

interface Handled {
  keep: boolean;
  pending: Pending | null;
}

/** Who of the connections that listen to a conversation is confirmed in it, and who could not be asked. */
interface Known {
  confirmed: string[];
  unknown: string[];
}

type Decision =
  | {
      audience: SlackConnection[];
      /** Null when the event did not state it (or stated it against the conversation's own id): judged as private. */
      kind: ConversationKind | null;
      /** Everybody in the conversation when it was read; null for a public channel (nobody is listed). */
      people: readonly string[] | null;
      names: Map<string, string[]>;
      /** Listening connections that could not be asked: told, never named. */
      unverified: string[];
    }
  | { drop: DropReason; kind: ConversationKind | null; known?: Known };

/**
 * A connection whose token stopped working still listens to what it chose: it cannot be asked, but whoever it was to hear for is
 * told. Judged as if it were active; paused, revoked and excluded ones are not.
 */
const asListening = (connection: SlackConnection): SlackConnection =>
  connection.status === "needs_reauth" ? { ...connection, status: "active" } : connection;

const hasStanding = (judged: readonly { standing: Standing }[], standing: Standing) =>
  judged.some((item) => item.standing === standing);

export function createListener(
  options: ListenerOptions,
): Listener & { lost(connection: SlackConnection): Promise<void> } {
  const { apps, transport, callers } = options;
  const { store, journal } = options;
  const dedupe = options.dedupe ?? createMemoryDedupe({ now: transport.now });
  const attempts = options.deliveryAttempts ?? 3;
  const handlerTimeoutMs = options.handlerTimeoutMs ?? 30_000;
  const abortGraceMs = options.handlerAbortGraceMs ?? 5_000;
  const callbackTimeoutMs = options.callbackTimeoutMs ?? 10_000;
  const leaseMs = options.journalLeaseMs ?? 30_000;
  const maintainEveryMs = options.maintainEveryMs ?? Math.max(1, Math.floor(leaseMs / 3));
  const concurrency = options.concurrency ?? 16;
  const queueMax = options.queueMax ?? 1_000;
  const instance = crypto.randomUUID();
  // Ends the deadlines of the work still running when the listener stops (see `within`).
  let stopping = new AbortController();

  const log = (entry: Record<string, string | number | boolean | null>) => options.log?.(entry);

  /** Calls a callback of the project and says whether it worked: a rejection, a throw or a silence is a failure, never a crash. */
  async function tell(name: string, call: () => void | Promise<void>): Promise<boolean> {
    try {
      await within(call, callbackTimeoutMs, name, "unavailable", stopping.signal);
      return true;
    } catch (error) {
      log({ event: "callback_failed", name, reason: callbackFailure(error, stopping.signal) });
      return false;
    }
  }

  // What was delivered about a message, to refuse what arrives late: a creation or an edit after the deletion, an edit older than
  // the one delivered. In memory and bounded: it does not survive a restart, and `eventTs` is there for the project to order.
  // `editStamp` orders edits (the `event_ts` of the last one delivered); `editedTs` is Slack's `edited.ts`, in whole seconds.
  interface Delivered {
    deleted: boolean;
    editStamp: string | null;
    editedTs: string | null;
  }
  const states = new Map<string, Delivered>();
  const stateKey = (appId: string, event: ParsedMessageEvent) =>
    `${appId}|${event.channelId}|${event.ts}`;
  const remember = (key: string, next: Delivered) => {
    states.delete(key);
    states.set(key, next);
    while (states.size > STATE_MAX) {
      const oldest = states.keys().next();
      if (oldest.done) break;
      states.delete(oldest.value);
    }
  };

  // The public channels a message was seen in, to notice one that became private (see `message`). In memory and bounded: it does not
  // survive a restart, and says nothing about who is in a conversation.
  // null: seen public; a ts: seen private after being public since then, so an event of it from before is a late one and does not
  // make the channel public again.
  const seen = new Map<string, string | null>();
  const mark = (key: string, since: string | null) => {
    seen.delete(key);
    seen.set(key, since);
    if (seen.size > STATE_MAX) seen.delete(seen.keys().next().value as string);
  };
  const rememberPublic = (key: string, at: string | null = null) => {
    const since = seen.get(key);
    if (since == null || (at !== null && compareTs(at, since) > 0)) mark(key, null);
  };

  // ----- who is in a conversation, and who hears it: read now, never remembered -----
  /** A connection as the store holds it now, only if it is the one asked for, in the workspace of the event. */
  async function currentOf(
    id: string,
    appId: string,
    teamId: string,
  ): Promise<SlackConnection | null> {
    const connection = await store.get(id);
    return connection &&
      connection.id === id &&
      connection.appId === appId &&
      connection.teamId === teamId
      ? connection
      : null;
  }

  const hasExclusions = (connection: SlackConnection) =>
    (connection.listening.excludeChannels?.length ?? 0) > 0 ||
    (connection.listening.excludedNames?.length ?? 0) > 0;

  /**
   * Of connections that listen to a conversation by the cheap rules, who is in it and hears it: everybody in a private conversation
   * is read from Slack now with one person's token (`hint` is asked first), and `standingOf` decides for each. Only a person who
   * excluded channels is asked about the conversation itself (its names: an excluded one is recognized by name when its id changed),
   * and only once they are known to be in it; one that cannot be asked is not known.
   */
  async function standings(
    connections: readonly SlackConnection[],
    channelId: string,
    kind: ConversationKind | null,
    hint: string | null,
  ): Promise<{
    judged: { connection: SlackConnection; standing: Standing; names: string[] }[];
    people: string[] | null;
  }> {
    const people =
      kind === "public_channel"
        ? null
        : await peopleIn({ callers, candidates: connections, channelId, hint });
    const judged = await Promise.all(
      connections.map(async (connection) => {
        let names: string[] = [];
        let standing = standingOf(connection, { id: channelId, kind }, people);
        if (standing === "in" && hasExclusions(connection)) {
          try {
            names = namesOf(await getConversation(await callers(connection.id), channelId));
            standing = standingOf(connection, { id: channelId, kind, names }, people);
          } catch (error) {
            standing = isNotMember(error) ? "not_a_member" : "membership_unverified";
          }
        }
        return { connection, standing, names };
      }),
    );
    return { judged, people };
  }

  // ----- telling the project what did not reach it -----
  /**
   * Of connections that could not be asked, the ones that still listen as stored now: a paused or removed one is told nothing.
   * A store that cannot answer leaves the connection in, told by id alone.
   */
  async function stillListening(
    ids: readonly string[],
    appId: string,
    teamId: string,
    channelId: string,
    kind: ConversationKind | null,
  ): Promise<string[]> {
    const kept: string[] = [];
    for (const id of ids) {
      try {
        const current = await currentOf(id, appId, teamId);
        if (current && listenRefusal(asListening(current), { id: channelId, kind }) === null)
          kept.push(id);
      } catch {
        kept.push(id);
      }
    }
    return kept;
  }

  /** Who of the connections that listen to a conversation is confirmed to be in it (judged now, by the same rule as a delivery). */
  async function participation(
    pending: Pick<Pending, "appId" | "teamId" | "channelId" | "kind" | "connectionIds">,
  ): Promise<Known> {
    const known: Known = { confirmed: [], unknown: [] };
    const listening: SlackConnection[] = [];
    const looked = await Promise.all(
      pending.connectionIds.map(async (id) => {
        try {
          return await currentOf(id, pending.appId, pending.teamId);
        } catch {
          // Cannot even read who they are: told by id only, without the conversation.
          known.unknown.push(id);
          return null;
        }
      }),
    );
    // A connection that was paused, excluded the conversation or is gone since hears nothing, and is told nothing.
    for (const connection of looked)
      if (
        connection &&
        listenRefusal(asListening(connection), { id: pending.channelId, kind: pending.kind }) ===
          null
      )
        listening.push(asListening(connection));
    if (listening.length === 0) return known;
    const { judged } = await standings(listening, pending.channelId, pending.kind, null);
    for (const { connection, standing } of judged)
      if (standing === "in") known.confirmed.push(connection.id);
      else if (standing === "membership_unverified") known.unknown.push(connection.id);
    return known;
  }

  /**
   * Tells the project an acknowledged message did not reach it. A private conversation is named only when somebody who listens to it
   * is confirmed to be in it; when nobody is, there is nothing to tell. True when the project took the notice (or there was none).
   */
  async function report(
    pending: Pending,
    reason: UndeliveredReason,
    known?: Known,
  ): Promise<boolean> {
    const { confirmed, unknown } = known ?? (await participation(pending));
    const paired = (ids: string[]) =>
      Promise.all(
        ids.map(async (connectionId) => ({
          connectionId,
          ownerId:
            (await currentOf(connectionId, pending.appId, pending.teamId).catch(() => null))
              ?.ownerId ?? null,
        })),
      );
    const { appId, teamId, change, channelId, ts, eventTs, eventId } = pending;
    let taken = true;
    // Who could not be asked is told by connection, without naming the conversation or anything of the message: they backfill what
    // they listen to. A public channel hides nothing.
    const open = pending.kind === "public_channel";
    const hidden = { messageTs: null, eventTs: null, eventId: null };
    for (const [ids, identity] of [
      [confirmed, { channelId, ts }],
      [unknown, null],
    ] as const) {
      if (ids.length === 0 || !options.onUndelivered) continue;
      const notice: Undelivered = {
        appId,
        teamId,
        change,
        identity,
        ...(identity || open ? { messageTs: ts, eventTs, eventId } : hidden),
        connections: await paired(ids),
        reason,
      };
      if (!(await tell("onUndelivered", () => options.onUndelivered?.(notice)))) taken = false;
    }
    return taken;
  }

  const pendingOf = (
    app: SlackAppConfig,
    event: ParsedMessageEvent,
    interested: readonly SlackConnection[],
  ): Pending => ({
    appId: app.appId,
    teamId: app.teamId,
    channelId: event.channelId,
    ts: event.ts,
    eventId: event.eventId,
    eventTs: event.eventTs,
    change: event.change,
    kind: event.kind,
    connectionIds: interested.map((connection) => connection.id),
  });

  /** The project is told a deletion could not be placed, so that it removes the copy it may hold. True when it took it (or there is no callback). */
  const tellDeletion = async (pending: Pending): Promise<boolean> =>
    !options.onDeletionWithoutAudience ||
    (await tell("onDeletionWithoutAudience", () =>
      options.onDeletionWithoutAudience?.({
        appId: pending.appId,
        teamId: pending.teamId,
        identity: { channelId: pending.channelId, ts: pending.ts },
      }),
    ));

  // ----- events that are not messages -----
  async function lifecycle(
    app: SlackAppConfig,
    event: ParsedLifecycleEvent,
  ): Promise<ReceiveOutcome> {
    // An uninstall or a revocation that does not say which workspace it is about is not acted on: it could be any, and a person is
    // matched by workspace and user, never by the user id alone.
    if (event.teamId !== app.teamId) {
      log({ event: "lifecycle_ignored", reason: "team_not_confirmed", appId: app.appId });
      return { status: "ignored" };
    }
    const connections = await connectionsOf(store, app);
    // The project is told first and the connection forgotten after: when the project cannot take the news the connection stays, the
    // event is not acknowledged and Slack sends it again.
    const lost = async (connection: SlackConnection, reason: ConnectionLostReason) => {
      const told = options.onConnectionLost
        ? await tell("onConnectionLost", () => options.onConnectionLost?.(connection, reason))
        : true;
      if (!told) throw new Error("connection_lost_callback_failed");
      await store.remove(connection.id);
      log({ event: reason, appId: app.appId, teamId: app.teamId });
    };
    for (const connection of connections) {
      if (event.type === "app_uninstalled") {
        await lost(connection, event.type);
      } else if (event.userIds.includes(connection.slackUserId)) {
        // A paused connection is not read, not even to check a token: it learns of the revocation when it resumes.
        if (connection.status === "paused") {
          log({ event: "tokens_revoked_paused", appId: app.appId, teamId: app.teamId });
          continue;
        }
        // A revocation event is checked before a connection is forgotten: the token is asked whether it still works.
        const verdict = await tokenVerdict(app, connection);
        if (verdict === "alive") {
          log({ event: "tokens_revoked_not_confirmed", appId: app.appId, teamId: app.teamId });
        } else if (verdict === "dead") {
          await lost(connection, event.type);
        } else {
          // Could not be checked: it stops hearing (the person connects again) but nothing is deleted on an unchecked word.
          await options.needsReauth(connection.id);
          log({ event: "tokens_revoked_unchecked", appId: app.appId, teamId: app.teamId });
        }
      }
    }
    return { status: "ignored" };
  }

  async function tokenVerdict(
    app: SlackAppConfig,
    connection: SlackConnection,
  ): Promise<"alive" | "dead" | "unknown"> {
    try {
      await transport.call({
        method: "auth.test",
        token: await options.userToken(connection.id),
        access: "read",
        limiterKey: limiterKeyOf(app, "auth.test"),
      });
      return "alive";
    } catch (error) {
      // An expired rotating token says nothing about the person's access: its refresh token may be good.
      return isSlackError(error, "auth") && error.code !== "token_expired" ? "dead" : "unknown";
    }
  }

  async function access(app: SlackAppConfig, event: ParsedAccessEvent): Promise<ReceiveOutcome> {
    if (event.teamId !== null && event.teamId !== app.teamId) return { status: "ignored" };
    const connections = await connectionsOf(store, app);
    if (event.reason === "channel_id_changed" && event.newChannelId !== null) {
      // The listening names conversations by id: it follows the new id, so a conversation that was excluded stays excluded and
      // one that was chosen stays chosen. Of a private conversation the new id goes only to a person confirmed to be in it: naming
      // an id in a listening is no way to learn the id of a conversation one is not in.
      const { channelId: oldId, newChannelId: newId } = event;
      let unread = 0;
      let followed = 0;
      for (const connection of connections) {
        const { channels, excludeChannels } = connection.listening;
        if (!channels?.includes(oldId) && !excludeChannels?.includes(oldId)) continue;
        // Only a person who chose the id is read to learn whether they are in it. One who only excluded it keeps it excluded under the
        // new id, whatever their status, and nothing is read with their token: the new id lands in their own row only.
        if (event.private && channels?.includes(oldId)) {
          const people = await peopleIn({ callers, candidates: [connection], channelId: newId });
          if (people === null) unread += 1;
          if (people === null || people.length === 0) continue;
          followed += 1;
        }
        await patchConnection(store, connection.id, (current) => {
          const listening = { ...current.listening };
          for (const key of ["channels", "excludeChannels"] as const) {
            const list = listening[key];
            if (list) listening[key] = list.map((id) => (id === oldId ? newId : id));
          }
          return { ...current, listening };
        });
      }
      if (unread > 0 && followed === 0) throw new Error("members_unreadable");
    }
    // Who lost access: the connections of the person the event names, whatever their status and listening (a paused one that left
    // must not show its old copy when it is resumed). The person is named by workspace and user together; a user id with no
    // workspace names nobody. With no person named, everybody who may have heard it.
    const person = event.userId !== null && event.userTeamId !== null ? event.userId : null;
    const concerned =
      person === null
        ? connections
        : connections.filter(
            (connection) =>
              connection.slackUserId === person && connection.teamId === event.userTeamId,
          );
    if (concerned.length === 0) return { status: "ignored" };
    // An event that names a person tells that person's owner. One that names nobody and is about a conversation that is not known to
    // be public names it to the project only when somebody who listens to it is confirmed in it: a private conversation nobody here
    // is in is not named. Not known (Slack could not answer): not acknowledged, so Slack sends it again.
    if (person === null && event.private) {
      const { confirmed, unknown } = await participation({
        appId: app.appId,
        teamId: app.teamId,
        channelId: event.newChannelId ?? event.channelId,
        kind: "private_channel",
        // Whoever excluded the conversation (by the id it had or the one it has) is outside the listening for it: not read.
        connectionIds: connections
          .filter(
            ({ listening }) =>
              !listening.excludeChannels?.includes(event.channelId) &&
              !listening.excludeChannels?.includes(event.newChannelId ?? event.channelId),
          )
          .map((connection) => connection.id),
      });
      if (confirmed.length === 0) {
        if (unknown.length > 0) throw new Error("members_unreadable");
        return { status: "ignored" };
      }
    }
    const told = options.onAccessChanged
      ? await tell("onAccessChanged", () =>
          options.onAccessChanged?.({
            appId: app.appId,
            teamId: app.teamId,
            channelId: event.channelId,
            reason: event.reason,
            userId: person,
            affected:
              person === null
                ? null
                : concerned.map((connection) => ({
                    connectionId: connection.id,
                    ownerId: connection.ownerId,
                  })),
            ...(event.newChannelId !== null ? { newChannelId: event.newChannelId } : {}),
          }),
        )
      : true;
    if (!told) throw new Error("access_callback_failed");
    // The channel is private from now on: a message of it is not a conversion to tell again.
    const key = `${app.appId}|${event.channelId}`;
    if (event.reason === "converted_to_private" && seen.get(key) === null) seen.delete(key);
    return { status: "ignored" };
  }

  // ----- who may have a message -----
  async function decide(
    app: SlackAppConfig,
    event: ParsedMessageEvent,
    interested: SlackConnection[],
  ): Promise<Decision> {
    // A kind the event did not state, or stated against the conversation's id, is a private conversation: who is in it is read.
    const { kind } = event;
    let candidates = interested;
    if (kind === "public_channel") {
      // Everybody can read a public channel, but a guest in none of it cannot: Slack's list of who may see the event says who.
      const named = audienceOf({
        appId: app.appId,
        authorizations: await fetchAuthorizations(transport, app, event.eventContext),
        candidates: interested,
      });
      if (named.dropped !== null) return { drop: named.dropped, kind };
      candidates = named.visibleTo;
    }
    const hint = event.firstAuthorized?.teamId === app.teamId ? event.firstAuthorized.userId : null;
    const { judged, people } = await standings(candidates, event.channelId, kind, hint);
    const audience = judged.filter((item) => item.standing === "in");
    const unverified = judged
      .filter((item) => item.standing === "membership_unverified")
      .map((item) => item.connection.id);
    if (audience.length === 0) {
      return {
        drop:
          (["membership_unverified", "not_a_member", "direct_peer_not_allowed"] as const).find(
            (standing) => hasStanding(judged, standing),
          ) ?? "not_listened",
        kind,
        // Somebody who refuses these peers is not told about the conversation; only who could not be asked is, by connection.
        known: { confirmed: [], unknown: unverified },
      };
    }
    return {
      audience: audience.map((item) => item.connection),
      kind,
      people,
      names: new Map(audience.map((item) => [item.connection.id, item.names])),
      unverified,
    };
  }

  // ----- delivering to the project -----
  /** Handlers that were given up while they still run: they keep their place against the concurrency limit. */
  let orphans = 0;
  let wake: () => void = () => undefined;

  /**
   * Hands the message to the project, up to `attempts` times. Before every attempt after the first the audience is judged again
   * (`rejudge` returns who may still have it): a pause or a new choice made while an attempt ran is never undone by a retry.
   * `orphan` is the handler that was given up while it still runs: whoever holds the keys of this delivery keeps them until it ends.
   */
  async function deliver(
    message: DeliveredMessage,
    rejudge: () => Promise<string[]>,
  ): Promise<{ result: "delivered" | "failed" | "withdrawn"; orphan: Promise<unknown> | null }> {
    let current = message;
    const failed = (error: unknown) =>
      tell("onDeliveryFailed", () => options.onDeliveryFailed?.(message.deliveryId, error));
    for (let attempt = 1; attempt <= attempts; attempt++) {
      if (attempt > 1) {
        let still: string[];
        try {
          still = await rejudge();
        } catch (error) {
          // Who may still have it cannot be read: not delivered blind, and not lost in silence either.
          await failed(error);
          return { result: "failed", orphan: null };
        }
        // Nobody who may have it is left: it is not delivered, and that is not a failure.
        if (still.length === 0) return { result: "withdrawn", orphan: null };
        current = { ...message, visibleTo: still };
      }
      // A stopped listener starts no attempt: what was not delivered stays in the journal for whoever takes it over.
      if (stopping.signal.aborted) return { result: "failed", orphan: null };
      const controller = new AbortController();
      const handed = current;
      const settled = Promise.resolve()
        .then(() =>
          outside(() => options.onMessage(handed, { signal: controller.signal, attempt })),
        )
        .then(
          () => ({ ok: true as const }),
          (error: unknown) => ({ ok: false as const, error }),
        );
      let verdict: { ok: true } | { ok: false; error: unknown };
      let abandoned = false;
      try {
        verdict = await within(
          settled,
          handlerTimeoutMs,
          "handler",
          "unavailable",
          stopping.signal,
        );
      } catch (error) {
        // Out of time. The handler is told to stop, and the delivery is not started again while it still runs: it is waited for.
        controller.abort();
        try {
          const later = await within(
            settled,
            abortGraceMs,
            "handler_abort",
            "unavailable",
            stopping.signal,
          );
          verdict = later.ok ? { ok: true } : { ok: false, error };
        } catch {
          // It does not stop: its place stays taken (it still runs) and the delivery is given up.
          abandoned = true;
          orphans += 1;
          void settled.then(() => {
            orphans -= 1;
            wake();
          });
          verdict = { ok: false, error };
        }
      }
      if (verdict.ok) return { result: "delivered", orphan: null };
      if (abandoned || attempt >= attempts) {
        await failed((verdict as { error: unknown }).error);
        return { result: "failed", orphan: abandoned ? settled : null };
      }
      await transport.sleep(100 * 2 ** (attempt - 1), stopping.signal);
    }
    return { result: "failed", orphan: null };
  }

  /**
   * What happens to one message event. `handled.keep` says its journal entry must stay for a later take-over; `handled.pending` is
   * who listened to it when it was journaled, so a failure of the store later still tells the project who to backfill for.
   */
  async function message(
    app: SlackAppConfig,
    event: ParsedMessageEvent,
    handled: Handled,
  ): Promise<ReceiveOutcome> {
    const deliveryId = `${app.appId}|${event.key}`;
    // The dedupe store first sees the event id alone: the conversation and the ts reach it only once somebody who listens is
    // confirmed to be in the conversation (`deliveryId` carries both).
    const eventKey = event.eventId ? `${app.appId}|event|${event.eventId}` : null;
    const claimed: string[] = [];
    // A store of keys that fails must not end in silence: it is reported like any other failure after the acknowledgement.
    const release = async () => {
      for (const key of claimed.splice(0)) await dedupe.release(key).catch(() => undefined);
    };
    // Whoever listens to this conversation, by the cheap rules: the connections a notice may concern.
    let interested: SlackConnection[] = [];
    const fail = async (reason: UndeliveredReason, known?: Known) => {
      const now = pendingOf(app, event, interested);
      const told = await report(
        handled.pending && now.connectionIds.length === 0 ? handled.pending : now,
        reason,
        known,
      );
      if (!told) handled.keep = true;
    };
    // Never the conversation or the ts: a private conversation nobody here is in must not be named in a log.
    const where = { appId: app.appId, teamId: app.teamId, eventId: event.eventId };
    // A failure nobody expected: logged by its name only, and the project is told what to backfill.
    const crashed = async (error: unknown): Promise<ReceiveOutcome> => {
      log({
        event: "listener_error",
        reason: error instanceof Error ? error.name : "unknown",
        ...where,
      });
      await fail("error");
      return { status: "failed", deliveryId };
    };
    const dropped = (
      reason: Extract<ReceiveOutcome, { status: "dropped" }>["reason"],
    ): ReceiveOutcome => {
      log({ event: "dropped", reason, ...where });
      return { status: "dropped", reason };
    };
    // Takes a key; true when it was free. A claim that may have been taken is given back with the others: nobody else would release it.
    const take = async (key: string): Promise<boolean> => {
      try {
        const free = await dedupe.claim(key);
        if (free) claimed.push(key);
        return free;
      } catch (error) {
        if (isSlackError(error, "unknown_outcome")) claimed.push(key);
        throw error;
      }
    };
    // A public channel that answers as a private one is a conversion: the project is told before the message is judged, whoever
    // listens (the id of a channel that was public is no secret). Told again at the next message when the project could not take it.
    const seenKey = `${app.appId}|${event.channelId}`;
    if (event.kind === "public_channel") rememberPublic(seenKey, event.eventTs ?? event.ts);
    else if (event.kind === "private_channel" && seen.get(seenKey) === null) {
      mark(seenKey, event.eventTs ?? event.ts);
      // Taken off before the project is asked: two messages arriving together tell it once.
      try {
        await access(app, {
          type: "access",
          reason: "converted_to_private",
          eventId: event.eventId,
          teamId: app.teamId,
          channelId: event.channelId,
          userId: null,
          userTeamId: null,
          private: false,
          newChannelId: null,
        });
      } catch {
        // Not told: it is told at the next message, so the channel is public again until then.
        mark(seenKey, null);
        log({ event: "conversion_not_told", ...where });
      }
    }
    // Nothing about a conversation nobody here listens to is written anywhere, not even the key that tells a repeat.
    try {
      const dead: SlackConnection[] = [];
      interested = await interestedOf(app, event, dead);
      if (dead.length > 0)
        await fail("membership_unverified", { confirmed: [], unknown: dead.map(({ id }) => id) });
    } catch (error) {
      return crashed(error);
    }
    if (interested.length === 0) {
      return dropped("no_connection_listening");
    }
    try {
      if (eventKey !== null && !(await take(eventKey))) {
        await release();
        return { status: "duplicate" };
      }
    } catch (error) {
      await release();
      return crashed(error);
    }
    try {
      const key = stateKey(app.appId, event);
      const known = states.get(key);
      if (known?.deleted === true && event.change !== "deleted") {
        return dropped("deleted_already");
      }
      const editedTs = event.message?.editedTs ?? null;
      const editStamp = event.eventTs ?? editedTs;
      if (event.change === "edited" && known !== undefined) {
        const older =
          editStamp !== null &&
          known.editStamp !== null &&
          compareTs(editStamp, known.editStamp) <= 0;
        // The same edit sent again with nothing to tell (a reply under it was deleted).
        const resent = event.unchanged && editedTs !== null && editedTs === known.editedTs;
        if (older || resent) return dropped("stale_edit");
      }
      let verdict = await decide(app, event, interested);
      // A deletion that cannot be placed because Slack did not answer is waited for and asked again: it is told to nobody while there
      // is still a chance to know who it concerns.
      for (
        let again = 1;
        event.change === "deleted" &&
        "drop" in verdict &&
        verdict.drop === "membership_unverified" &&
        again < attempts;
        again++
      ) {
        await transport.sleep(100 * 2 ** (again - 1), stopping.signal);
        verdict = await decide(app, event, interested);
      }
      if ("drop" in verdict) {
        const result = dropped(verdict.drop);
        // A public conversation that somebody listens to, and a list that does not name them, is a doubt the project must close.
        // So is somebody who listens and could not be asked, whatever the reason the rest of the audience was dropped.
        const tellsProject =
          TRANSIENT_DROPS.has(verdict.drop) || verdict.drop === "no_authorization_matches";
        if (tellsProject) {
          await release();
          const known = verdict.known
            ? {
                confirmed: verdict.known.confirmed,
                unknown: await stillListening(
                  verdict.known.unknown,
                  app.appId,
                  app.teamId,
                  event.channelId,
                  verdict.kind,
                ),
              }
            : undefined;
          await fail(verdict.drop, known);
        }
        // A deletion in a public channel whose audience could not be established: the project removes the copy it may hold. Never
        // through `onMessage`. A private conversation is never named on a failure to read who is in it: whoever could not be asked is
        // told by connection (above) and nobody is named the conversation.
        if (
          event.change === "deleted" &&
          verdict.kind === "public_channel" &&
          TRANSIENT_DROPS.has(verdict.drop) &&
          !(await tellDeletion(pendingOf(app, event, interested)))
        ) {
          handled.keep = true;
          return { status: "failed", deliveryId };
        }
        return result;
      }
      // Somebody is confirmed in the conversation: from here the key may carry it.
      if (!(await take(deliveryId))) {
        await release();
        return { status: "duplicate" };
      }
      // Somebody who listens and could not be asked is not left out in silence: told by connection, never with the conversation.
      if (verdict.unverified.length > 0) {
        const still = await stillListening(
          verdict.unverified,
          app.appId,
          app.teamId,
          event.channelId,
          verdict.kind,
        );
        if (still.length > 0)
          await fail("membership_unverified", { confirmed: [], unknown: still });
      }
      // The decision took a few network calls, and a delivery may be tried again later: what the person decided meanwhile counts.
      // The WHOLE listening is judged again, by the same rule, on the connection as it is stored now (status, kinds, channels,
      // exclusions, scope, and the direct peers against who is in the conversation).
      const toldLost = new Set<string>();
      const judgeAgain = async (
        candidates: readonly SlackConnection[],
        readPeople: (heard: SlackConnection[]) => Promise<readonly string[] | null>,
      ): Promise<SlackConnection[]> => {
        // Who still hears it, as stored now: a connection paused or excluded meanwhile is not asked anything, with any token.
        const heard: SlackConnection[] = [];
        const lost: string[] = [];
        for (const connection of candidates) {
          const current = await currentOf(connection.id, app.appId, app.teamId);
          if (
            current &&
            listenRefusal(asListening(current), { id: event.channelId, kind: verdict.kind }) ===
              null
          ) {
            // A token that stopped working meanwhile is not left out in silence: told by connection, never with the conversation.
            if (current.status === "needs_reauth") lost.push(current.id);
            else heard.push(current);
          }
        }
        // Once for a message and a connection, however many attempts of the delivery judge it again.
        const news = lost.filter((id) => !toldLost.has(id));
        for (const id of news) toldLost.add(id);
        if (news.length > 0) await fail("membership_unverified", { confirmed: [], unknown: news });
        if (heard.length === 0) return [];
        const people = await readPeople(heard);
        return heard.filter((current) => {
          const names = verdict.names.get(current.id);
          const conversation = {
            id: event.channelId,
            kind: verdict.kind,
            ...(names ? { names } : {}),
          };
          return standingOf(current, conversation, people) === "in";
        });
      };
      const audience = await judgeAgain(verdict.audience, async () => verdict.people);
      if (audience.length === 0) {
        return dropped("not_listened");
      }
      const delivered: DeliveredMessage = {
        deliveryId,
        change: event.change,
        appId: app.appId,
        teamId: app.teamId,
        identity: { channelId: event.channelId, ts: event.ts },
        conversation: { id: event.channelId, kind: verdict.kind },
        message: event.message,
        eventTs: event.eventTs,
        visibleTo: audience.map((connection) => connection.id),
        isExternallyShared: event.isExternallyShared,
        eventId: event.eventId,
      };
      // A delivery tried again reads who is in the conversation again: somebody who left during the first attempt is not handed it.
      const outcome = await deliver(delivered, async () =>
        (
          await judgeAgain(audience, async (heard) => {
            if (verdict.kind === "public_channel") return null;
            const people = await peopleIn({
              callers,
              candidates: heard,
              channelId: event.channelId,
            });
            if (people === null) throw new Error("members_unreadable");
            return people;
          })
        ).map((connection) => connection.id),
      );
      if (outcome.result === "withdrawn") {
        return dropped("not_listened");
      }
      if (outcome.result === "delivered") {
        remember(key, {
          deleted: event.change === "deleted" || known?.deleted === true,
          editStamp:
            event.change === "edited" && editStamp !== null
              ? editStamp
              : (known?.editStamp ?? null),
          editedTs:
            event.change === "edited" && editedTs !== null ? editedTs : (known?.editedTs ?? null),
        });
        return { status: "delivered", deliveryId, visibleTo: delivered.visibleTo };
      }
      // A handler that was given up and still runs keeps the keys of this delivery: a repeat from Slack must not start a second copy.
      if (outcome.orphan !== null) {
        const keep = claimed.splice(0);
        void outcome.orphan.finally(() => {
          for (const key of keep) void dedupe.release(key).catch(() => undefined);
        });
      } else await release();
      // The identity goes to `onUndelivered` too: one place for everything that must be backfilled.
      // Judged again like any notice: a person who paused or left meanwhile is not told.
      await fail("error", await participation(pendingOf(app, event, audience)));
      return { status: "failed", deliveryId };
    } catch (error) {
      await release();
      return crashed(error);
    }
  }

  // Events about one message are handled one after the other, in the order they arrived.
  const lanes = new Map<string, Promise<unknown>>();
  function inOrder<T>(key: string, work: () => Promise<T>): Promise<T> {
    const previous = lanes.get(key) ?? Promise.resolve();
    const run = previous.then(work, work);
    const tail = run.then(
      () => undefined,
      () => undefined,
    );
    lanes.set(key, tail);
    void tail.then(() => {
      if (lanes.get(key) === tail) lanes.delete(key);
    });
    return run;
  }

  async function process(
    appId: string,
    payload: unknown,
    handled: Handled = { keep: false, pending: null },
  ): Promise<ReceiveOutcome> {
    const app = apps.get(appId);
    if (!app) return { status: "ignored" };
    const event = parseEvent(payload);
    if (event === null) return { status: "ignored" };
    if (event.type === "message") {
      // An event is for the app that says so: one that names no app, or another, is not taken for this one.
      if (event.apiAppId !== appId) return { status: "ignored" };
      return inOrder(`${appId}|${event.channelId}|${event.ts}`, () => message(app, event, handled));
    }
    return event.type === "access" ? access(app, event) : lifecycle(app, event);
  }

  async function interestedOf(
    app: SlackAppConfig,
    event: ParsedMessageEvent,
    dead?: SlackConnection[],
  ): Promise<SlackConnection[]> {
    const conversation = { id: event.channelId, kind: event.kind };
    const found = await connectionsOf(store, app);
    // Those whose token stopped working would have heard it: they are told, not left out in silence.
    dead?.push(
      ...found.filter(
        (connection) =>
          connection.status === "needs_reauth" &&
          listenRefusal(asListening(connection), conversation) === null,
      ),
    );
    return found.filter((connection) => listenRefusal(connection, conversation) === null);
  }

  // ----- the work queue: a real limit on what runs at once and on what waits -----
  const waiting: { run: () => Promise<void>; id: string | null; pending: Pending | null }[] = [];
  let running = 0;
  let reserved = 0;
  let closing = false;
  const idleWaiters: (() => void)[] = [];
  /** Entries this process handles now: their lease is renewed. */
  const inflight = new Map<string, Pending>();
  /** Settlings under way, so that `idle` waits for them. */
  const settling = new Set<Promise<void>>();
  /** Entries whose project was told (or the message delivered) and whose journal would not settle: tried again. */
  const unsettled = new Set<string>();
  const settleIdle = () => {
    if (running === 0 && waiting.length === 0 && reserved === 0 && settling.size === 0)
      for (const waker of idleWaiters.splice(0)) waker();
  };
  function pump() {
    while (!closing && running + orphans < concurrency && waiting.length > 0) {
      const job = waiting.shift() as (typeof waiting)[number];
      running += 1;
      job
        .run()
        .catch(() => log({ event: "listener_error", reason: "unhandled" }))
        .finally(() => {
          running -= 1;
          pump();
          settleIdle();
        });
    }
    watchStarvation();
    settleIdle();
  }
  wake = pump;

  /** Works through `items` with at most `concurrency` calls at a time, taking no new one once `halted()`. */
  async function inBatches<T>(
    items: readonly T[],
    work: (item: T) => Promise<unknown>,
    halted: () => boolean = () => false,
  ): Promise<void> {
    let next = 0;
    await Promise.all(
      Array.from({ length: Math.min(concurrency, items.length) }, async () => {
        while (next < items.length && !halted()) await work(items[next++] as T);
      }),
    );
  }

  // Handlers that never end hold every place: what waits behind them would wait for good. After `handlerTimeoutMs` of that, what
  // is queued goes back to the project through `onUndelivered` (`handlers_stuck`) and its entries leave the journal. The kit cannot
  // stop a handler that ignores its signal: only the project can make it end.
  let starving: ReturnType<typeof setTimeout> | null = null;
  let starvationTold = false;
  function watchStarvation() {
    if (orphans < concurrency) starvationTold = false;
    if (closing || orphans < concurrency || waiting.length === 0) {
      if (starving !== null) clearTimeout(starving);
      starving = null;
      return;
    }
    if (starving !== null) return;
    starving = setTimeout(() => {
      starving = null;
      const stuck = waiting.splice(0);
      if (!starvationTold) log({ event: "handlers_stuck", waiting: stuck.length });
      starvationTold = true;
      const returning = inBatches(stuck, async (job) => {
        if (job.id === null || job.pending === null) return;
        inflight.delete(job.id);
        if (await report(job.pending, "handlers_stuck")) await settleEntry(job.id);
      });
      settling.add(returning);
      void returning.finally(() => {
        settling.delete(returning);
        watchStarvation();
        settleIdle();
      });
    }, handlerTimeoutMs);
    (starving as { unref?: () => void }).unref?.();
  }

  /** Takes an entry off the journal, off the slot of the work: a journal that is slow or down holds nobody up. */
  function settleEntry(id: string): Promise<void> {
    const work = (async () => {
      try {
        await journal.settle(id);
        unsettled.delete(id);
      } catch {
        // Not lost: tried again at the next upkeep, and if it stays, the lease ends and the entry is taken over.
        unsettled.add(id);
        log({ event: "journal_settle_failed" });
      }
    })();
    settling.add(work);
    void work.finally(() => {
      settling.delete(work);
      settleIdle();
    });
    return work;
  }

  let sequence = 0;

  /** Extends the lease of what this process handles. Short and on its own timer: nothing else can make it late. */
  let renewing = false;
  /** Entries this process took over and is telling the project about: they keep their lease like what is in hand. */
  const reporting = new Set<string>();
  async function renewLeases(): Promise<void> {
    if (renewing || (inflight.size === 0 && reporting.size === 0)) return;
    renewing = true;
    try {
      const mine = [...inflight.keys(), ...reporting];
      await journal.renew(instance, mine, leaseMs);
    } catch {
      log({ event: "journal_renew_failed" });
    } finally {
      renewing = false;
    }
  }

  let maintaining = false;
  /** Gives back what this process owns: another one takes it over at once. It always runs at a stop, whatever hung before it. */
  const handBack = () =>
    journal.release(instance).catch(() => log({ event: "journal_release_failed" }));

  // The connections whose `needs_reauth` the project took, and the ones being told now: each is told again only while it is owed.
  const told = new Set<string>();
  async function lost(connection: SlackConnection, fresh = true): Promise<void> {
    const { id } = connection;
    if (fresh) told.delete(id);
    if (!options.onConnectionLost || told.has(id)) return;
    told.add(id);
    if (
      !(await tell("onConnectionLost", () =>
        options.onConnectionLost?.(connection, "needs_reauth"),
      ))
    )
      told.delete(id);
  }
  /** What the project has not taken yet about a connection that needs the person again. */
  async function reauthOwed(): Promise<void> {
    if (!options.onConnectionLost) return;
    for (const app of apps.values())
      for (const connection of await connectionsOf(store, app).catch(() => []))
        if (connection.status !== "needs_reauth") told.delete(connection.id);
        else if (!closing) await lost(connection, false);
  }

  async function maintain(): Promise<{ recovered: number }> {
    const result = await upkeepOfJournal();
    if (!closing) await reauthOwed();
    return result;
  }

  async function upkeepOfJournal(): Promise<{ recovered: number }> {
    if (closing || maintaining) return { recovered: 0 };
    maintaining = true;
    let recovered = 0;
    let claimedNow: DeliveryJournalEntry[] = [];
    try {
      await renewLeases();
      await inBatches([...unsettled], settleEntry, () => closing);
      let taken: DeliveryJournalEntry[] = [];
      try {
        taken = await journal.claimExpired(instance, leaseMs, 100);
        claimedNow = taken;
      } catch (error) {
        log({ event: "journal_claim_failed" });
        // A claim abandoned at the stop can still land: what it took goes back.
        if (closing && error instanceof DeadlineError)
          void error.late.then((landed) => {
            if (landed) void handBack();
          });
        return { recovered };
      }
      // The whole batch is held from the moment it is claimed: telling the project about the first must not let the lease of the last run out.
      for (const entry of taken) reporting.add(entry.id);
      await inBatches(
        taken,
        async (entry) => {
          // Still being handled here, or already told and waiting to be settled: not a loss.
          if (inflight.has(entry.id) || unsettled.has(entry.id)) {
            reporting.delete(entry.id);
            return;
          }
          // Telling the project can take a while: what this process handles keeps its lease meanwhile.
          void renewLeases();
          // Owned here with a lease now: when the project cannot take the notice it comes round again when the lease ends.
          let told: boolean;
          try {
            const pending: Pending = { ...entry, eventTs: entry.eventTs ?? null };
            const known = await participation(pending);
            // A deletion that was not settled: the project gets what it needs to remove its copy, as many times as it takes, when
            // somebody who listens is confirmed in the conversation; whoever could not be asked is told by connection only.
            told =
              (entry.change !== "deleted" ||
                known.confirmed.length === 0 ||
                (await tellDeletion(pending))) &&
              (await report(pending, "recovered", known));
          } finally {
            reporting.delete(entry.id);
          }
          if (!told) return;
          recovered += 1;
          await settleEntry(entry.id);
        },
        () => closing,
      );
    } finally {
      for (const entry of claimedNow) reporting.delete(entry.id);
      maintaining = false;
      // A stop that came while this claimed gave nothing back to this process's entries: they go back now.
      if (closing) await handBack();
    }
    return { recovered };
  }

  let timer: ReturnType<typeof setInterval> | null = null;
  let renewTimer: ReturnType<typeof setInterval> | null = null;

  return {
    receive: (appId, payload) => process(appId, payload),
    async accept(appId, payload) {
      const app = apps.get(appId);
      if (!app || closing) return false;
      const event = parseEvent(payload);
      if (event === null) return true;
      if (event.type !== "message") {
        // Rare and quick (a revocation, somebody leaving, a channel id changing): done before the acknowledgement, so a failure
        // makes Slack send it again instead of losing it.
        try {
          await process(appId, payload);
          return true;
        } catch {
          log({ event: "listener_error", reason: "event_not_applied", appId });
          return false;
        }
      }
      if (event.apiAppId !== appId) return true;
      // Places are taken before anything is awaited: many envelopes arriving together cannot all pass the same check.
      if (waiting.length + reserved >= queueMax) {
        log({ event: "queue_full", appId });
        return false;
      }
      sequence += 1;
      const id = `${instance}|${appId}|${event.eventId ?? event.key}|${sequence}`;
      reserved += 1;
      let pending: Pending | null = null;
      try {
        // A conversation nobody here listens to is not written down: the journal holds what could have to be backfilled.
        // Those whose token stopped working are in the entry too: the notice to them is kept and retried like any other.
        const dead: SlackConnection[] = [];
        const interested = [...(await interestedOf(app, event, dead)), ...dead];
        if (interested.length > 0) {
          pending = pendingOf(app, event, interested);
          const written = pending;
          await journal.record(
            {
              id,
              appId,
              teamId: app.teamId,
              channelId: event.channelId,
              ts: event.ts,
              eventId: event.eventId,
              eventTs: event.eventTs,
              change: event.change,
              kind: event.kind,
              connectionIds: written.connectionIds,
              instance,
            },
            leaseMs,
          );
        }
      } catch (error) {
        log({ event: "journal_failed", appId });
        // It may be written after the deadline: Slack sends the event again, so this copy is taken off now and once more when the
        // write lands, so that a late write does not bring back an entry nobody owns.
        if (pending !== null) {
          void settleEntry(id);
          if (error instanceof DeadlineError)
            void error.late.then((landed) => {
              // Also after a stop: it is retired whoever ended the wait.
              if (landed) void outside(() => settleEntry(id));
            });
        }
        return false;
      } finally {
        reserved -= 1;
        settleIdle();
      }
      if (pending !== null) inflight.set(id, pending);
      const journaled = pending !== null;
      waiting.push({
        id: journaled ? id : null,
        pending,
        run: async () => {
          const handled: Handled = { keep: false, pending };
          try {
            await process(appId, payload, handled);
          } finally {
            // Whatever the outcome, the project was told (delivered, dropped for a final reason, or `onUndelivered`): the entry goes,
            // unless the project could not be told: then it stays, and the lease decides who tries again.
            if (journaled) {
              inflight.delete(id);
              if (!handled.keep) void settleEntry(id);
            }
          }
        },
      });
      pump();
      return true;
    },
    idle() {
      if (running === 0 && waiting.length === 0 && reserved === 0 && settling.size === 0)
        return Promise.resolve();
      return new Promise<void>((resolve) => idleWaiters.push(resolve));
    },
    async drain(timeoutMs) {
      // A deadline is real time, not the injected clock.
      let late = false;
      let deadline: ReturnType<typeof setTimeout> | null = null;
      const timeUp = new Promise<void>((resolve) => {
        deadline = setTimeout(() => {
          late = true;
          resolve();
        }, timeoutMs);
      });
      let unfinished = 0;
      try {
        await Promise.race([this.idle(), timeUp]);
        closing = true;
        stopping.abort();
        for (const handle of [timer, renewTimer]) if (handle !== null) clearInterval(handle);
        timer = null;
        renewTimer = null;
        if (starving !== null) clearTimeout(starving);
        starving = null;
        unfinished = running + waiting.length + reserved;
        waiting.length = 0;
        // What was delivered and could not be taken off the journal is tried again, a few at a time and no longer than the deadline.
        await Promise.race([inBatches([...unsettled], settleEntry, () => late), timeUp]);
      } finally {
        if (deadline !== null) clearTimeout(deadline);
        inflight.clear();
        // What was queued and never started, and what was still running, goes back: another process takes it over at once.
        await handBack();
        options.onEnd?.();
      }
      return { unfinished };
    },
    maintain,
    lost,
    async start() {
      closing = false;
      if (stopping.signal.aborted) stopping = new AbortController();
      if (maintainEveryMs > 0 && timer === null) {
        timer = setInterval(() => void maintain(), maintainEveryMs);
        (timer as { unref?: () => void }).unref?.();
        // Renewing is its own timer, so that a long upkeep never lets the lease of what is in hand run out.
        renewTimer = setInterval(() => void renewLeases(), maintainEveryMs);
        (renewTimer as { unref?: () => void }).unref?.();
      }
      await maintain();
    },
  };
}

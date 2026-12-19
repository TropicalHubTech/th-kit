// From an Events API payload to the project: who may see it, who chose to hear it, once, with an audience on every message, and
// nothing lost without the project being told. An envelope is accepted only after the project's journal holds its identity; what
// happens after that ends in one of three ways: delivered, dropped for a final reason, or reported through `onUndelivered`.
import { audienceOf, fetchAuthorizations, heardBy, type DropReason } from "./audience.ts";
import type { Caller } from "./caller.ts";
import { directPeers, getConversation } from "./conversations.ts";
import { isSlackError } from "./errors.ts";
import {
  parseEvent,
  type AccessReason,
  type MessageChange,
  type ParsedAccessEvent,
  type ParsedLifecycleEvent,
  type ParsedMessageEvent,
} from "./events.ts";
import { directPeersAllow, listenRefusal } from "./listening.ts";
import { compareTs, type SlackMessage } from "./messages.ts";
import { patchConnection } from "./patch.ts";
import { limiterKeyOf } from "./credentials.ts";
import type { Transport } from "./transport.ts";
import type {
  ConnectionStore,
  ConversationKind,
  DeliveryJournal,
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
   * Slack's own clock for this event (`event_ts`). Events of one message can arrive out of order: order them by `eventTs`, and by
   * `message.editedTs` for edits, never by arrival. The kit itself drops a creation or an edit that arrives after the deletion or
   * a newer edit it already delivered (in memory: it does not survive a restart).
   */
  eventTs: string | null;
  /** The connections that may see it AND chose to hear it. Never wider than that. */
  visibleTo: string[];
  /**
   * False only for a deletion whose audience could not be established: it carries the identity and nothing else, so the project
   * can remove a copy it already holds. Never true for a created or edited message with an empty `visibleTo`.
   */
  audienceKnown: boolean;
  isExternallyShared: boolean;
  eventId: string | null;
}

export type ReceiveOutcome =
  | { status: "delivered"; deliveryId: string; visibleTo: string[] }
  | { status: "dropped"; reason: DropReason | "deleted_already" | "stale_edit" }
  | { status: "duplicate" }
  | { status: "ignored" }
  | { status: "failed"; deliveryId: string };

export type ConnectionLostReason = "tokens_revoked" | "app_uninstalled";

/** Why an acknowledged message did not reach the project: Slack will not send it again, so backfill that conversation. */
export type UndeliveredReason = DropReason | "error" | "restart" | "overloaded" | "stopped";

export interface Undelivered {
  appId: string;
  identity: { channelId: string; ts: string };
  reason: UndeliveredReason;
}

/** Somebody may no longer see a conversation, or its id changed. Ask `recheckAudience` who still can. */
export interface AccessChanged {
  appId: string;
  teamId: string;
  channelId: string;
  reason: AccessReason;
  /** Who left, when the event says. */
  userId: string | null;
  /** The connections that lost access; null: everybody who heard the conversation may have, so recheck. */
  connectionIds: string[] | null;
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

export interface ListenerOptions {
  apps: ReadonlyMap<string, SlackAppConfig>;
  store: ConnectionStore;
  transport: Transport;
  callers: (connectionId: string) => Promise<Caller>;
  journal: DeliveryJournal;
  /** Called once per message with the audience. A rejection or a timeout is retried, then reported to `onDeliveryFailed`. */
  onMessage: (message: DeliveredMessage) => Promise<void>;
  onDeliveryFailed?: (deliveryId: string, error: unknown) => void;
  /** A connection whose tokens Slack revoked (or whose app was uninstalled) was forgotten. */
  onConnectionLost?: (
    connection: SlackConnection,
    reason: ConnectionLostReason,
  ) => Promise<void> | void;
  /** An acknowledged message that did not reach the project, and why. Never carries the text. */
  onUndelivered?: (drop: Undelivered) => void;
  onAccessChanged?: (change: AccessChanged) => void;
  dedupe?: DedupeStore;
  /** Fixed keys only: reason, app, team, event id. Never a text, a file URL, a token or the id of a conversation. */
  log?: SlackLogger;
  /** Attempts of `onMessage` before the delivery is given up (the backfill then closes the gap). Default 3. */
  deliveryAttempts?: number;
  /** A handler that takes longer than this fails the attempt. Default 30000. */
  handlerTimeoutMs?: number;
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
   * answer Slack 200 (or acknowledge the envelope). False means it could not be taken (journal failure, a full queue): answer
   * a failure, so Slack sends it again. Events that are not messages are queued without a journal entry.
   */
  accept(appId: string, payload: unknown): Promise<boolean>;
  /** Resolves when nothing is queued or running. */
  idle(): Promise<void>;
  /** Waits for what is queued or running up to `timeoutMs`, stops taking work, and says how much was left (it stays in the journal). */
  drain(timeoutMs: number): Promise<{ unfinished: number }>;
  /** Reports what the journal still holds from a previous run through `onUndelivered`, then clears it. */
  reportPending(): Promise<number>;
}

/** Reasons that may pass: another delivery of the same event may find Slack able to answer. */
const TRANSIENT_DROPS = new Set<DropReason>([
  "visibility_unknown",
  "kind_unknown",
  "direct_lookup_failed",
  "membership_unverified",
]);

const STATE_MAX = 50_000;

export function createListener(options: ListenerOptions): Listener {
  const { apps, store, transport, callers, journal } = options;
  const dedupe = options.dedupe ?? createMemoryDedupe({ now: transport.now });
  const attempts = options.deliveryAttempts ?? 3;
  const handlerTimeoutMs = options.handlerTimeoutMs ?? 30_000;
  const concurrency = options.concurrency ?? 16;
  const queueMax = options.queueMax ?? 1_000;

  const log = (entry: Record<string, string | number | boolean | null>) => options.log?.(entry);
  const undelivered = (
    app: SlackAppConfig,
    event: ParsedMessageEvent,
    reason: UndeliveredReason,
  ) => {
    try {
      options.onUndelivered?.({
        appId: app.appId,
        identity: { channelId: event.channelId, ts: event.ts },
        reason,
      });
    } catch {
      /* a failing callback must not stop the listener */
    }
  };

  // What was delivered about a message, to refuse what arrives late: a creation or an edit after the deletion, an edit older than
  // the one delivered. In memory and bounded: it does not survive a restart, and `eventTs` is there for the project to order.
  const states = new Map<string, { deleted: boolean; editedTs: string | null }>();
  const stateKey = (appId: string, event: ParsedMessageEvent) =>
    `${appId}|${event.channelId}|${event.ts}`;
  const remember = (key: string, next: { deleted: boolean; editedTs: string | null }) => {
    states.delete(key);
    states.set(key, next);
    while (states.size > STATE_MAX) {
      const oldest = states.keys().next();
      if (oldest.done) break;
      states.delete(oldest.value);
    }
  };

  async function lifecycle(
    app: SlackAppConfig,
    event: ParsedLifecycleEvent,
  ): Promise<ReceiveOutcome> {
    // An uninstall that does not say which workspace it is about is not acted on: it could be any.
    if (event.type === "app_uninstalled" && event.teamId !== app.teamId) {
      log({ event: "lifecycle_ignored", reason: "team_not_confirmed", appId: app.appId });
      return { status: "ignored" };
    }
    if (event.teamId !== null && event.teamId !== app.teamId) return { status: "ignored" };
    const connections = await store.listByTeam(app.appId, app.teamId);
    const lost = async (connection: SlackConnection, reason: ConnectionLostReason) => {
      try {
        await options.onConnectionLost?.(connection, reason);
      } catch {
        log({ event: "connection_lost_callback_failed", appId: app.appId, teamId: app.teamId });
      }
    };
    for (const connection of connections) {
      if (event.type === "app_uninstalled") {
        await store.remove(connection.id);
        await lost(connection, event.type);
        log({ event: event.type, appId: app.appId, teamId: app.teamId });
      } else if (event.userIds.includes(connection.slackUserId)) {
        // A revocation event is checked before a connection is forgotten: the token is asked whether it still works.
        const verdict = await tokenVerdict(app, connection);
        if (verdict === "alive") {
          log({ event: "tokens_revoked_not_confirmed", appId: app.appId, teamId: app.teamId });
        } else if (verdict === "dead") {
          await store.remove(connection.id);
          await lost(connection, event.type);
          log({ event: event.type, appId: app.appId, teamId: app.teamId });
        } else {
          // Could not be checked: it stops hearing (the person connects again) but nothing is deleted on an unchecked word.
          await patchConnection(store, connection.id, (current) => ({
            ...current,
            status: current.status === "paused" ? "paused" : "needs_reauth",
          }));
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
      const credentials = await store.loadCredentials(connection.id);
      if (!credentials) return "dead";
      await transport.call({
        method: "auth.test",
        token: credentials.userToken,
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
    const connections = await store.listByTeam(app.appId, app.teamId);
    if (event.reason === "channel_id_changed" && event.newChannelId !== null) {
      // The listening names conversations by id: it follows the new id, so a conversation that was excluded stays excluded and
      // one that was chosen stays chosen.
      const { channelId: oldId, newChannelId: newId } = event;
      for (const connection of connections) {
        const { channels, excludeChannels } = connection.listening;
        if (!channels?.includes(oldId) && !excludeChannels?.includes(oldId)) continue;
        await patchConnection(store, connection.id, (current) => ({
          ...current,
          listening: {
            ...current.listening,
            ...(current.listening.channels
              ? { channels: swap(current.listening.channels, oldId, newId) }
              : {}),
            ...(current.listening.excludeChannels
              ? { excludeChannels: swap(current.listening.excludeChannels, oldId, newId) }
              : {}),
          },
        }));
      }
    }
    const concerned =
      event.userId === null
        ? connections
        : connections.filter((connection) => connection.slackUserId === event.userId);
    // Only a conversation somebody here hears (or heard) is worth telling the project about.
    const relevant = concerned.filter(
      (connection) =>
        connection.status === "active" &&
        listenRefusal(connection, { id: event.channelId, kind: null }) === null &&
        (connection.listening.channels === undefined ||
          connection.listening.channels.includes(event.channelId) ||
          event.newChannelId !== null),
    );
    if (event.reason !== "channel_id_changed" && relevant.length === 0)
      return { status: "ignored" };
    try {
      options.onAccessChanged?.({
        appId: app.appId,
        teamId: app.teamId,
        channelId: event.channelId,
        reason: event.reason,
        userId: event.userId,
        connectionIds: event.userId === null ? null : relevant.map((connection) => connection.id),
        ...(event.newChannelId !== null ? { newChannelId: event.newChannelId } : {}),
      });
    } catch {
      /* a failing callback must not stop the listener */
    }
    return { status: "ignored" };
  }

  const swap = (list: readonly string[], from: string, to: string) =>
    list.map((id) => (id === from ? to : id));

  type Decision =
    | {
        audience: SlackConnection[];
        kind: ConversationKind | null;
        audienceKnown: true;
        peers: Map<string, readonly string[]>;
      }
    | {
        audience: [];
        kind: ConversationKind | null;
        audienceKnown: false;
        reason: DropReason;
      }
    | { drop: DropReason };

  async function decide(app: SlackAppConfig, event: ParsedMessageEvent): Promise<Decision> {
    const candidates = (await store.listByTeam(app.appId, app.teamId)).filter(
      (connection) => connection.status === "active",
    );
    // Cheap rules first, with no network: nobody who hears this conversation, nothing to ask Slack.
    const interested = candidates.filter(
      (connection) => listenRefusal(connection, { id: event.channelId, kind: event.kind }) === null,
    );
    if (interested.length === 0) return { drop: "no_connection_listening" };
    const authorizations = await fetchAuthorizations(transport, app, event.eventContext);
    const named = audienceOf({ appId: app.appId, authorizations, candidates: interested });
    if (named.dropped === "visibility_unknown")
      return event.change === "deleted"
        ? { audience: [], kind: event.kind, audienceKnown: false, reason: "visibility_unknown" }
        : { drop: "visibility_unknown" };
    if (named.dropped !== null) return { drop: named.dropped };
    let kind = event.kind;
    if (kind === null) {
      for (const connection of named.visibleTo) {
        try {
          kind = (await getConversation(await callers(connection.id), event.channelId)).kind;
          break;
        } catch {
          kind = null;
        }
      }
      if (kind === null) return { drop: "kind_unknown" };
    }
    let heard = heardBy(named.visibleTo, { id: event.channelId, kind });
    if (heard.length === 0) return { drop: "not_listened" };
    if (kind === "private_channel" || kind === "im" || kind === "mpim") {
      // The list says who can see the event; for a conversation that is not public each person is asked with their OWN token too,
      // and what cannot be confirmed is not delivered.
      const checks = await Promise.all(
        heard.map(async (connection) => {
          try {
            await getConversation(await callers(connection.id), event.channelId);
            return "member" as const;
          } catch (error) {
            return isSlackError(error) && (error.kind === "not_found" || error.kind === "forbidden")
              ? ("not_member" as const)
              : ("unknown" as const);
          }
        }),
      );
      const members = heard.filter((_, index) => checks[index] === "member");
      if (members.length === 0)
        return { drop: checks.includes("unknown") ? "membership_unverified" : "not_a_member" };
      heard = members;
    }
    const peers = new Map<string, readonly string[]>();
    if (kind === "im" || kind === "mpim") {
      const allowed: SlackConnection[] = [];
      let dropped: DropReason | null = null;
      for (const connection of heard) {
        let others: readonly string[] | null = null;
        try {
          others = await directPeers(await callers(connection.id), event.channelId, kind);
        } catch {
          others = null;
        }
        if (others === null) {
          dropped = "direct_lookup_failed";
          continue;
        }
        peers.set(connection.id, others);
        if (directPeersAllow(connection, others)) allowed.push(connection);
        else dropped ??= "direct_peer_not_allowed";
      }
      if (allowed.length === 0) return { drop: dropped ?? "direct_peer_not_allowed" };
      heard = allowed;
    }
    return { audience: heard, kind, audienceKnown: true, peers };
  }

  const withTimeout = <T>(work: Promise<T>): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("handler_timeout")), handlerTimeoutMs);
      work.then(
        (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        (error: unknown) => {
          clearTimeout(timer);
          reject(error);
        },
      );
    });

  async function deliver(message: DeliveredMessage): Promise<boolean> {
    for (let attempt = 1; attempt <= attempts; attempt++) {
      try {
        await withTimeout(Promise.resolve().then(() => options.onMessage(message)));
        return true;
      } catch (error) {
        if (attempt === attempts) {
          try {
            options.onDeliveryFailed?.(message.deliveryId, error);
          } catch {
            /* a failing callback must not stop the listener */
          }
          return false;
        }
        await transport.sleep(100 * 2 ** (attempt - 1));
      }
    }
    return false;
  }

  async function message(app: SlackAppConfig, event: ParsedMessageEvent): Promise<ReceiveOutcome> {
    const deliveryId = `${app.appId}|${event.key}`;
    const keys = [event.eventId ? `${app.appId}|event|${event.eventId}` : null, deliveryId].filter(
      (key): key is string => key !== null,
    );
    const claimed: string[] = [];
    // A store of keys that fails must not end in silence: it is reported like any other failure after the acknowledgement.
    const release = async () => {
      for (const key of claimed.splice(0)) await dedupe.release(key).catch(() => undefined);
    };
    try {
      for (const key of keys) {
        if (await dedupe.claim(key)) claimed.push(key);
        else {
          await release();
          return { status: "duplicate" };
        }
      }
    } catch (error) {
      await release();
      log({
        event: "listener_error",
        reason: error instanceof Error ? error.name : "unknown",
        appId: app.appId,
        teamId: app.teamId,
        eventId: event.eventId,
      });
      undelivered(app, event, "error");
      return { status: "failed", deliveryId };
    }
    // Never the conversation or the ts: a private conversation nobody here is in must not be named in a log.
    const where = { appId: app.appId, teamId: app.teamId, eventId: event.eventId };
    try {
      const key = stateKey(app.appId, event);
      const known = states.get(key);
      if (known?.deleted === true && event.change !== "deleted") {
        log({ event: "dropped", reason: "deleted_already", ...where });
        return { status: "dropped", reason: "deleted_already" };
      }
      const editStamp = event.message?.editedTs ?? event.eventTs;
      if (
        event.change === "edited" &&
        known?.editedTs != null &&
        editStamp !== null &&
        compareTs(editStamp, known.editedTs) <= 0
      ) {
        log({ event: "dropped", reason: "stale_edit", ...where });
        return { status: "dropped", reason: "stale_edit" };
      }
      const verdict = await decide(app, event);
      if ("drop" in verdict) {
        log({ event: "dropped", reason: verdict.drop, ...where });
        if (TRANSIENT_DROPS.has(verdict.drop)) {
          await release();
          undelivered(app, event, verdict.drop);
        }
        return { status: "dropped", reason: verdict.drop };
      }
      let audience: SlackConnection[] = verdict.audience;
      if (verdict.audienceKnown) {
        // The decision took a few network calls: what the person decided meanwhile counts. The WHOLE listening is judged again on
        // the connection as it is now (status, kinds, channels, exclusions, scope, and the direct peers against who is in it).
        const fresh: SlackConnection[] = [];
        for (const connection of verdict.audience) {
          const current = await store.get(connection.id);
          if (
            !current ||
            listenRefusal(current, { id: event.channelId, kind: verdict.kind }) !== null
          )
            continue;
          const others = verdict.peers.get(connection.id);
          if (others !== undefined && !directPeersAllow(current, others)) continue;
          fresh.push(current);
        }
        if (fresh.length === 0) {
          log({ event: "dropped", reason: "not_listened", ...where });
          return { status: "dropped", reason: "not_listened" };
        }
        audience = fresh;
      } else log({ event: "audience_unknown", reason: verdict.reason, ...where });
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
        audienceKnown: verdict.audienceKnown,
        isExternallyShared: event.isExternallyShared,
        eventId: event.eventId,
      };
      if (await deliver(delivered)) {
        remember(key, {
          deleted: event.change === "deleted" || known?.deleted === true,
          editedTs:
            event.change === "edited" && editStamp !== null ? editStamp : (known?.editedTs ?? null),
        });
        return { status: "delivered", deliveryId, visibleTo: delivered.visibleTo };
      }
      await release();
      // The identity goes to `onUndelivered` too: one place for everything that must be backfilled.
      undelivered(app, event, "error");
      return { status: "failed", deliveryId };
    } catch (error) {
      await release();
      log({
        event: "listener_error",
        reason: error instanceof Error ? error.name : "unknown",
        ...where,
      });
      undelivered(app, event, "error");
      return { status: "failed", deliveryId };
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

  async function process(appId: string, payload: unknown): Promise<ReceiveOutcome> {
    const app = apps.get(appId);
    if (!app) return { status: "ignored" };
    const event = parseEvent(payload);
    if (event === null) return { status: "ignored" };
    if (event.type === "message") {
      if (event.apiAppId !== null && event.apiAppId !== appId) return { status: "ignored" };
      return inOrder(`${appId}|${event.channelId}|${event.ts}`, () => message(app, event));
    }
    return event.type === "access" ? access(app, event) : lifecycle(app, event);
  }

  // ----- the work queue: a real limit on what runs at once and on what waits -----
  const waiting: (() => Promise<void>)[] = [];
  let running = 0;
  let closing = false;
  const idleWaiters: (() => void)[] = [];
  const settleIdle = () => {
    if (running === 0 && waiting.length === 0 && reserved === 0)
      for (const wake of idleWaiters.splice(0)) wake();
  };
  function pump() {
    while (!closing && running < concurrency && waiting.length > 0) {
      const job = waiting.shift() as () => Promise<void>;
      running += 1;
      job()
        .catch(() => log({ event: "listener_error", reason: "unhandled" }))
        .finally(() => {
          running -= 1;
          pump();
          settleIdle();
        });
    }
    settleIdle();
  }

  let sequence = 0;
  let reserved = 0;
  const instance = Math.random().toString(36).slice(2, 8);

  async function anybodyListens(app: SlackAppConfig, event: ParsedMessageEvent): Promise<boolean> {
    const candidates = await store.listByTeam(app.appId, app.teamId);
    return candidates.some(
      (connection) => listenRefusal(connection, { id: event.channelId, kind: event.kind }) === null,
    );
  }

  return {
    receive: process,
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
      // Places are taken before anything is awaited: many envelopes arriving together cannot all pass the same check.
      if (waiting.length + reserved >= queueMax) {
        log({ event: "queue_full", appId });
        return false;
      }
      sequence += 1;
      const id = `${instance}|${appId}|${event.eventId ?? event.key}|${sequence}`;
      reserved += 1;
      let journaled = true;
      try {
        // A conversation nobody here listens to is not written down: the journal holds what could have to be backfilled.
        journaled = await anybodyListens(app, event).catch(() => true);
        if (journaled)
          await journal.record({
            id,
            appId,
            teamId: app.teamId,
            channelId: event.channelId,
            ts: event.ts,
            eventId: event.eventId,
            recordedAt: transport.now(),
          });
      } catch {
        log({ event: "journal_failed", appId });
        return false;
      } finally {
        reserved -= 1;
        settleIdle();
      }
      waiting.push(async () => {
        try {
          await process(appId, payload);
        } finally {
          // Whatever the outcome, the project was told (delivered, dropped for a final reason, or `onUndelivered`).
          if (journaled)
            await journal.settle(id).catch(() => log({ event: "journal_settle_failed", appId }));
        }
      });
      pump();
      return true;
    },
    idle() {
      if (running === 0 && waiting.length === 0 && reserved === 0) return Promise.resolve();
      return new Promise<void>((resolve) => idleWaiters.push(resolve));
    },
    async drain(timeoutMs) {
      // A deadline is real time, not the injected clock.
      let timer: ReturnType<typeof setTimeout> | null = null;
      await Promise.race([
        this.idle(),
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, timeoutMs);
        }),
      ]);
      if (timer !== null) clearTimeout(timer);
      closing = true;
      const unfinished = running + waiting.length + reserved;
      // What was queued and never started, and what was still running, stays in the journal: the next start reports it.
      waiting.length = 0;
      return { unfinished };
    },
    async reportPending() {
      const entries = await journal.pending();
      for (const entry of entries) {
        try {
          options.onUndelivered?.({
            appId: entry.appId,
            identity: { channelId: entry.channelId, ts: entry.ts },
            reason: "restart",
          });
        } catch {
          /* a failing callback must not stop the start */
        }
        await journal.settle(entry.id).catch(() => undefined);
      }
      return entries.length;
    },
  };
}

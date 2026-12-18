// From an Events API payload to the project: who may see it, who chose to hear it, once, with an audience on every message.
import { patchConnection } from "./patch.ts";
import {
  audienceOf,
  fetchAuthorizations,
  heardBy,
  heardWithPeers,
  type DropReason,
} from "./audience.ts";
import type { Caller } from "./caller.ts";
import { directPeers, getConversation } from "./conversations.ts";
import {
  parseEvent,
  type MessageChange,
  type ParsedLifecycleEvent,
  type ParsedMessageEvent,
} from "./events.ts";
import { isSlackError } from "./errors.ts";
import { listenRefusal } from "./listening.ts";
import type { SlackMessage } from "./messages.ts";
import type { Transport } from "./transport.ts";
import type {
  ConnectionStore,
  ConversationKind,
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
  /** Common to every app that sees this message: the same shared-channel message arriving through two apps has one `identity`. */
  identity: { channelId: string; ts: string };
  conversation: { id: string; kind: ConversationKind | null };
  /** The message as it is now. Null for a deletion. */
  message: SlackMessage | null;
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
  | { status: "dropped"; reason: DropReason }
  | { status: "duplicate" }
  | { status: "ignored" }
  | { status: "failed"; deliveryId: string };

export type ConnectionLostReason = "tokens_revoked" | "app_uninstalled";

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
  /** Called once per message with the audience. A rejection is retried, then reported to `onDeliveryFailed`. */
  onMessage: (message: DeliveredMessage) => Promise<void>;
  onDeliveryFailed?: (deliveryId: string, error: unknown) => void;
  /** A connection whose tokens Slack revoked (or whose app was uninstalled) was forgotten. */
  onConnectionLost?: (
    connection: SlackConnection,
    reason: ConnectionLostReason,
  ) => Promise<void> | void;
  dedupe?: DedupeStore;
  /** Fixed keys only: reason, app, team, channel, ts, event id. Never a text, a file URL or a token. */
  log?: SlackLogger;
  /**
   * A message was acknowledged to Slack and then dropped for a reason that may pass (Slack could not answer who may see it). Slack
   * will not send it again: close the hole with a backfill of that conversation. Never carries the text.
   */
  onUndelivered?: (drop: {
    appId: string;
    identity: { channelId: string; ts: string };
    reason: DropReason;
  }) => void;
  /** Attempts of `onMessage` before the delivery is given up (the backfill then closes the gap). Default 3. */
  deliveryAttempts?: number;
}

export interface Listener {
  /** Processes one payload to the end. Use it in tests and where the caller can wait. */
  receive(appId: string, payload: unknown): Promise<ReceiveOutcome>;
  /** For HTTP: returns at once so the caller can answer Slack within its deadline; the work goes on in the background. */
  enqueue(appId: string, payload: unknown): void;
  /** Resolves when nothing is being processed. For a clean shutdown and for tests. */
  idle(): Promise<void>;
}

/** Reasons that may pass: another delivery of the same event may find Slack able to answer. */
const TRANSIENT_DROPS = new Set<DropReason>([
  "visibility_unknown",
  "kind_unknown",
  "direct_lookup_failed",
  "membership_unverified",
]);

export function createListener(options: ListenerOptions): Listener {
  const { apps, store, transport, callers } = options;
  const dedupe = options.dedupe ?? createMemoryDedupe({ now: transport.now });
  const attempts = options.deliveryAttempts ?? 3;

  const log = (entry: Record<string, string | number | boolean | null>) => options.log?.(entry);

  async function lifecycle(
    app: SlackAppConfig,
    event: ParsedLifecycleEvent,
  ): Promise<ReceiveOutcome> {
    if (event.teamId !== null && event.teamId !== app.teamId) return { status: "ignored" };
    const connections = await store.listByTeam(app.appId, app.teamId);
    const lost = (connection: SlackConnection, reason: ConnectionLostReason) =>
      Promise.resolve(options.onConnectionLost?.(connection, reason));
    for (const connection of connections) {
      if (event.type === "app_uninstalled" || event.userIds.includes(connection.slackUserId)) {
        await store.remove(connection.id);
        await lost(connection, event.type);
        log({ event: event.type, appId: app.appId, teamId: app.teamId });
      } else if (connection.botUserId !== null && event.botUserIds.includes(connection.botUserId)) {
        const credentials = await store.loadCredentials(connection.id);
        if (credentials)
          await store.saveCredentials(
            connection.id,
            {
              ...credentials,
              botToken: null,
              botRefreshToken: null,
              botExpiresAt: null,
              version: credentials.version + 1,
            },
            credentials.version,
          );
        await patchConnection(store, connection.id, (current) => ({ ...current, botUserId: null }));
        log({ event: "bot_token_revoked", appId: app.appId, teamId: app.teamId });
      }
    }
    return { status: "ignored" };
  }

  async function decide(
    app: SlackAppConfig,
    event: ParsedMessageEvent,
  ): Promise<
    | { audience: SlackConnection[]; kind: ConversationKind | null; audienceKnown: true }
    | { audience: []; kind: ConversationKind | null; audienceKnown: false; reason: DropReason }
    | { drop: DropReason }
  > {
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
    if (kind === "im" || kind === "mpim") {
      const withPeers = await heardWithPeers(heard, async (connection) =>
        directPeers(await callers(connection.id), event.channelId, kind),
      );
      if (withPeers.allowed.length === 0)
        return { drop: withPeers.dropped ?? "direct_peer_not_allowed" };
      return { audience: withPeers.allowed, kind, audienceKnown: true };
    }
    return { audience: heard, kind, audienceKnown: true };
  }

  async function deliver(message: DeliveredMessage): Promise<boolean> {
    for (let attempt = 1; attempt <= attempts; attempt++) {
      try {
        await options.onMessage(message);
        return true;
      } catch (error) {
        if (attempt === attempts) {
          options.onDeliveryFailed?.(message.deliveryId, error);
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
    for (const key of keys) {
      if (await dedupe.claim(key)) claimed.push(key);
      else {
        for (const mine of claimed) await dedupe.release(mine);
        return { status: "duplicate" };
      }
    }
    const release = async () => {
      for (const key of claimed) await dedupe.release(key);
    };
    const where = {
      appId: app.appId,
      teamId: app.teamId,
      channel: event.channelId,
      ts: event.ts,
      eventId: event.eventId,
    };
    try {
      const verdict = await decide(app, event);
      if ("drop" in verdict) {
        log({ event: "dropped", reason: verdict.drop, ...where });
        if (TRANSIENT_DROPS.has(verdict.drop)) {
          await release();
          options.onUndelivered?.({
            appId: app.appId,
            identity: { channelId: event.channelId, ts: event.ts },
            reason: verdict.drop,
          });
        }
        return { status: "dropped", reason: verdict.drop };
      }
      if (verdict.audienceKnown) {
        // The decision took a few network calls: a pause, a revocation or a new listening choice made meanwhile counts.
        const fresh: SlackConnection[] = [];
        for (const connection of verdict.audience) {
          const current = await store.get(connection.id);
          if (
            current &&
            current.status === "active" &&
            listenRefusal(current, { id: event.channelId, kind: verdict.kind }) === null
          )
            fresh.push(current);
        }
        if (fresh.length === 0) {
          log({ event: "dropped", reason: "not_listened", ...where });
          return { status: "dropped", reason: "not_listened" };
        }
        verdict.audience = fresh;
      }
      if (!verdict.audienceKnown)
        log({ event: "audience_unknown", reason: verdict.reason, ...where });
      const delivered: DeliveredMessage = {
        deliveryId,
        change: event.change,
        appId: app.appId,
        teamId: app.teamId,
        identity: { channelId: event.channelId, ts: event.ts },
        conversation: { id: event.channelId, kind: verdict.kind },
        message: event.message,
        visibleTo: verdict.audience.map((connection) => connection.id),
        audienceKnown: verdict.audienceKnown,
        isExternallyShared: event.isExternallyShared,
        eventId: event.eventId,
      };
      if (await deliver(delivered))
        return { status: "delivered", deliveryId, visibleTo: delivered.visibleTo };
      await release();
      return { status: "failed", deliveryId };
    } catch (error) {
      await release();
      log({
        event: "listener_error",
        reason: error instanceof Error ? error.name : "unknown",
        ...where,
      });
      return { status: "failed", deliveryId };
    }
  }

  async function receive(appId: string, payload: unknown): Promise<ReceiveOutcome> {
    const app = apps.get(appId);
    if (!app) return { status: "ignored" };
    const event = parseEvent(payload);
    if (event === null) return { status: "ignored" };
    if (event.type === "message") {
      if (event.apiAppId !== null && event.apiAppId !== appId) return { status: "ignored" };
      return inOrder(`${appId}|${event.channelId}|${event.ts}`, () => message(app, event));
    }
    return lifecycle(app, event);
  }

  // Events about one message are handled one after the other, in the order they arrived: a deletion never overtakes the
  // creation it deletes, so the project never stores a message after it was deleted.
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

  const running = new Set<Promise<unknown>>();
  return {
    receive,
    enqueue(appId, payload) {
      const work: Promise<unknown> = receive(appId, payload)
        .catch(() => {
          log({ event: "listener_error", reason: "unhandled", appId });
        })
        .finally(() => running.delete(work));
      running.add(work);
    },
    async idle() {
      while (running.size > 0) await Promise.allSettled(running);
    },
  };
}

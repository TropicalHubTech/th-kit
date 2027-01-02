import { isInstant } from "./limit.ts";
import { modelFamily } from "./models.ts";
import {
  AiProviderError,
  type AiProvider,
  type CallOptions,
  type CompletionRequest,
} from "./types.ts";

// Several subscriptions of one account holder, one after the other. Each is used until it runs out or is refused, and is then
// left alone until its hour, so that no question waits for one that is known to be out.

export type SubscriptionRestReason = "limit" | "refused";

export interface SubscriptionRest {
  reason: SubscriptionRestReason;
  /** Epoch milliseconds. */
  until: number;
  /** Set when only the models of this family rest (`opus`); without it the whole subscription does. */
  family?: string | undefined;
}

/** A subscription as the app keeps it, with whatever else the app needs to connect it. */
export interface PooledSubscription {
  id: string;
  /** Changes when the credential is replaced or connected again: the rest of the one before is not its own. */
  version: string | number;
  /** The rest the app stored for it (`onRest`), so that a restart does not ask it before its hour. */
  rest?: SubscriptionRest | null | undefined;
}

/** What answers for a subscription. `close` is called once it left the list; it must not cut the calls under way. */
export type SubscriptionConnection = AiProvider & { close?: (() => void) | undefined };

export interface SubscriptionPoolOptions<Entry, Connection> {
  /** In the order they are to be used. Asked at every `usable`, so one added, removed or reconnected counts at once. */
  list: () => Promise<readonly Entry[]>;
  /** Called once for each version of a subscription, when it can first answer. Wrap in `coveredProvider` to cost zero. */
  connect: (entry: Entry) => Connection;
  /** To store and to show: the widest rest in force, then the longest; null when it is back. */
  onRest?: ((entry: Entry, rest: SubscriptionRest | null) => void | Promise<void>) | undefined;
  /** A failure of `onRest`: the call goes on with the rest in memory. */
  onRestError?: ((error: unknown) => void) | undefined;
  /** How long one rests when no hour that can be believed was said. Default one hour. */
  unknownRestMs?: number | undefined;
  now?: (() => number) | undefined;
}

export interface UsableSubscription<Entry, Connection> {
  id: string;
  /** The connection, watched for limits and refusals: give this one to a router. */
  provider: AiProvider;
  /** The entry the app listed. */
  source: Entry;
  /** What `connect` returned, for what is not part of `AiProvider`. */
  connection: Connection;
}

export interface SubscriptionPool<Entry, Connection> {
  /**
   * The ones that can answer now, in order. With a `model`, without those whose family of it rests. Each keeps the same
   * `provider` while its version is the same.
   */
  usable(model?: string): Promise<UsableSubscription<Entry, Connection>[]>;
}

const DEFAULT_UNKNOWN_REST_MS = 3_600_000;
/** No hour further than this is believed: the longest window of a subscription is seven days. */
const LONGEST_REST_MS = 8 * 24 * 3_600_000;
const WHOLE = "";
/** The lines a Claude subscription limits apart, as a window names them (`seven_day_opus`). */
const CLAUDE_FAMILIES = ["opus", "sonnet", "haiku", "fable"];

interface Held extends SubscriptionRest {
  /** The hour was assumed, not said. */
  isAssumed: boolean;
}

interface Member<Entry, Connection> {
  entry: Entry;
  opened: { connection: Connection; provider: AiProvider } | null;
  /** By family; `WHOLE` for the subscription. One that is over stays until a call answers. */
  rests: Map<string, Held>;
  /** Grows with each rest: a call that answers after one it did not see clears nothing. */
  rested: number;
  /** What the app was last told. */
  told: string | null;
  /** Hours the app has already been told or has told: reading one back is not news. */
  known: Set<number>;
}

const familyOf = (window: string | undefined, model: string): string | undefined =>
  window === undefined
    ? undefined
    : [modelFamily(model), ...CLAUDE_FAMILIES].find(
        (family) => family !== undefined && window.endsWith(`_${family}`),
      );

const keyOf = (rest: SubscriptionRest | null): string | null =>
  rest && `${rest.reason} ${rest.until} ${rest.family ?? WHOLE}`;

const plain = ({ reason, until, family }: SubscriptionRest): SubscriptionRest => ({
  reason,
  until,
  ...(family ? { family } : {}),
});

/** A refusal, also as the kit wraps it after a tool ran. */
const isRefusal = (error: AiProviderError): boolean =>
  error.code === "refused" ||
  (error.code === "invalid_response" &&
    error.cause instanceof AiProviderError &&
    error.cause.code === "refused");

export function createSubscriptionPool<
  Entry extends PooledSubscription,
  Connection extends SubscriptionConnection,
>(options: SubscriptionPoolOptions<Entry, Connection>): SubscriptionPool<Entry, Connection> {
  type One = Member<Entry, Connection>;
  const now = options.now ?? Date.now;
  const unknownRestMs = options.unknownRestMs ?? DEFAULT_UNKNOWN_REST_MS;
  let members = new Map<string, One>();
  let asked = 0;
  let applied = 0;

  /** The rest in force for a model; without one, only of the whole subscription. */
  const restOf = (one: One, model?: string): Held | undefined => {
    const family = model === undefined ? undefined : modelFamily(model);
    return [one.rests.get(WHOLE), family ? one.rests.get(family) : undefined].find(
      (rest) => rest !== undefined && rest.until > now(),
    );
  };

  const reportFailure = (error: unknown) => options.onRestError?.(error);

  const tell = (one: One, rest: SubscriptionRest | null) => {
    if (keyOf(rest) === one.told) return;
    one.told = keyOf(rest);
    if (rest) one.known.add(rest.until);
    try {
      void Promise.resolve(options.onRest?.(one.entry, rest)).catch(reportFailure);
    } catch (error) {
      reportFailure(error);
    }
  };

  /** Tells the widest rest in force, then the longest, or that there is none. */
  const tellInForce = (one: One) => {
    const inForce = [...one.rests.values()]
      .filter((rest) => rest.until > now())
      .sort((a, b) => b.until - a.until);
    const rest = inForce.find((entry) => entry.family === undefined) ?? inForce[0];
    tell(one, rest ? plain(rest) : null);
  };

  const rest = (
    one: One,
    reason: SubscriptionRestReason,
    said: number | undefined,
    family: string | undefined,
    startedAt: number,
  ) => {
    const at = now();
    const isSaid = said !== undefined && said > at;
    const until = isSaid ? Math.min(said, at + LONGEST_REST_MS) : at + unknownRestMs;
    const held = one.rests.get(family ?? WHOLE);
    // A call that began before the rest in force ended knows nothing new, unless it brings a later hour or the first one said.
    if (held && startedAt < held.until && !(isSaid && (held.isAssumed || until > held.until)))
      return;
    one.rests.set(family ?? WHOLE, { reason, until, family, isAssumed: !isSaid });
    one.rested += 1;
    tellInForce(one);
  };

  const watch = (one: One, connection: Connection): AiProvider => ({
    get defaultModel() {
      return connection.defaultModel;
    },
    get isCovered() {
      return connection.isCovered;
    },
    get pricing() {
      return connection.pricing;
    },
    async complete(request: CompletionRequest, call?: CallOptions) {
      // A provider held from before: nothing is asked of what is known to be out.
      const resting = restOf(one, request.model);
      if (resting)
        throw Object.assign(
          new AiProviderError(
            resting.reason === "refused" ? "refused" : "unavailable",
            "The subscription is resting.",
          ),
          { retryAt: resting.until },
          resting.reason === "limit" ? { isUsageLimit: true } : {},
        );
      const startedAt = now();
      const seen = one.rested;
      // A late answer of a version that was replaced, or of one that left the list, says nothing of what is there now.
      const isCurrent = () => members.get(one.entry.id) === one;
      try {
        const result = await connection.complete(request, call);
        if (isCurrent() && one.rested === seen) {
          const family = modelFamily(request.model);
          one.rests.delete(WHOLE);
          if (family) one.rests.delete(family);
          tellInForce(one);
        }
        return result;
      } catch (error) {
        if (isCurrent() && error instanceof AiProviderError) {
          if (isRefusal(error)) rest(one, "refused", undefined, undefined, startedAt);
          else if (error.isUsageLimit || error.retryAt !== undefined) {
            const family = familyOf(error.limitWindow, request.model);
            rest(one, "limit", error.retryAt, family, startedAt);
          }
        }
        throw error;
      }
    },
  });

  /** Takes what the app stored, when it is not what it was told here: another process may have written it. */
  const adopt = (one: One) => {
    const stored = one.entry.rest;
    if (!stored || !isInstant(stored.until) || one.known.has(stored.until)) return;
    one.known.add(stored.until);
    const key = stored.family ?? WHOLE;
    const until = Math.min(stored.until, now() + LONGEST_REST_MS);
    if ((one.rests.get(key)?.until ?? 0) >= until) return;
    one.rests.set(key, { ...plain(stored), until, isAssumed: false });
    // One in force is a limit the calls under way did not see.
    if (until > now()) one.rested += 1;
    // The app holds it already: only a change is told.
    one.told = keyOf(plain(stored));
  };

  const close = (one: One) => {
    try {
      one.opened?.connection.close?.();
    } catch {
      // What left the list is forgotten whatever its closing says.
    }
  };

  const apply = (entries: readonly Entry[]) => {
    const next = new Map<string, One>();
    for (const entry of entries) {
      if (next.has(entry.id)) continue;
      let one = members.get(entry.id);
      const isReplaced = one !== undefined && one.entry.version !== entry.version;
      const wasResting = isReplaced && (one?.told !== null || Boolean(entry.rest));
      if (!one || isReplaced) {
        if (one) close(one);
        one = { entry, opened: null, rests: new Map(), rested: 0, told: null, known: new Set() };
        // What is stored beside a new credential is still of the one before.
        if (isReplaced && entry.rest) one.known.add(entry.rest.until);
      }
      one.entry = entry;
      next.set(entry.id, one);
      if (wasResting) {
        one.told = "replaced";
        tell(one, null);
      }
      adopt(one);
    }
    for (const [id, one] of members) if (!next.has(id)) close(one);
    members = next;
  };

  return {
    async usable(model) {
      const turn = ++asked;
      const entries = await options.list();
      // A list asked before the one already taken is older than it, however late it arrives.
      if (turn > applied) {
        applied = turn;
        apply(entries);
      }
      return [...members.values()]
        .filter((one) => !restOf(one, model))
        .map((one) => {
          if (!one.opened) {
            const connection = options.connect(one.entry);
            one.opened = { connection, provider: watch(one, connection) };
          }
          return { id: one.entry.id, source: one.entry, ...one.opened };
        });
    },
  };
}

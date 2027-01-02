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
  /**
   * Set when only the models of this family rest (`opus`, or the very name that was asked when it does not say one);
   * without it the whole subscription does.
   */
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
  /**
   * To store and to show: the widest rest in force, then the longest; null when it is back. The writes of one entry wait for
   * each other (one that never settles holds those after it), and one that failed is tried again the next time there is
   * reason to.
   */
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
  /** What the app was last told, and what it is known to hold: they differ while a write is under way. */
  told: string | null;
  saved: string | null;
  /** A write failed: the next `usable` says it again. */
  isBehind: boolean;
  /** Hours the app has already been told or has told: reading one back is not news. */
  known: Set<number>;
}

/**
 * The family of a name, read the same way when it rests and when it is asked: the Claude line it says wherever it says it
 * (`claude-opus-5-fast`, a cloud id with a prefix), else the family of the id. A name that says none answers only for
 * itself.
 */
const familyOfName = (model: string): string | undefined => {
  const words = model.toLowerCase().split(/[^a-z]+/);
  return CLAUDE_FAMILIES.find((family) => words.includes(family)) ?? modelFamily(model);
};

/** What a limit puts to rest: the family its window names and the name that was told, or else the whole subscription. */
const restedBy = (window: string | undefined, model: string): string[] => {
  const own = familyOfName(model);
  const family = [own, ...CLAUDE_FAMILIES].find(
    (name) => name !== undefined && window?.endsWith(`_${name}`),
  );
  if (family === undefined) return [WHOLE];
  return family === own ? [family] : [family, model];
};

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
  /** The last write of each id still under way. */
  const writing = new Map<string, Promise<void>>();
  let asked = 0;
  let applied = 0;

  /** Under what a rest that holds this model may be kept. */
  const keysOf = (model: string): string[] => [WHOLE, familyOfName(model) ?? model, model];

  /** The rest in force for a model; without one, only of the whole subscription. */
  const restOf = (one: One, model?: string): Held | undefined =>
    (model === undefined ? [WHOLE] : keysOf(model))
      .map((key) => one.rests.get(key))
      .find((rest) => rest !== undefined && rest.until > now());

  const reportFailure = (error: unknown) => options.onRestError?.(error);

  /** One write of an entry at a time, so that a slow one never lands after a later one. */
  const queue = (id: string, write: () => Promise<void>) => {
    const before = writing.get(id);
    const next = before ? before.then(write, write) : write();
    writing.set(id, next);
    const done = () => {
      if (writing.get(id) === next) writing.delete(id);
    };
    void next.then(done, done);
  };

  const tell = (one: One, rest: SubscriptionRest | null) => {
    one.isBehind = false;
    const key = keyOf(rest);
    if (key === one.told) return;
    one.told = key;
    if (rest) one.known.add(rest.until);
    const entry = one.entry;
    queue(entry.id, async () => {
      try {
        await options.onRest?.(entry, rest);
        one.saved = key;
      } catch (error) {
        // Nothing newer was said meanwhile: what the app holds is still what it held.
        if (one.told === key) {
          one.told = one.saved;
          one.isBehind = true;
        }
        reportFailure(error);
      }
    });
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
    keys: readonly string[],
    startedAt: number,
  ) => {
    const at = now();
    const isSaid = said !== undefined && said > at;
    const until = isSaid ? Math.min(said, at + LONGEST_REST_MS) : at + unknownRestMs;
    let isNews = false;
    for (const key of keys) {
      const held = one.rests.get(key);
      // A call that began before the rest in force ended knows nothing new, unless it brings a later hour or the first one said.
      if (held && startedAt < held.until && !(isSaid && (held.isAssumed || until > held.until)))
        continue;
      one.rests.set(key, { reason, until, family: key || undefined, isAssumed: !isSaid });
      isNews = true;
    }
    if (!isNews) return;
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
          for (const key of keysOf(request.model)) one.rests.delete(key);
          tellInForce(one);
        }
        return result;
      } catch (error) {
        if (isCurrent() && error instanceof AiProviderError) {
          if (isRefusal(error)) rest(one, "refused", undefined, [WHOLE], startedAt);
          else if (error.isUsageLimit || error.retryAt !== undefined) {
            const keys = restedBy(error.limitWindow, request.model);
            rest(one, "limit", error.retryAt, keys, startedAt);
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
    one.told = one.saved = keyOf(plain(stored));
    one.isBehind = false;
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
      const before = members.get(entry.id);
      const isReplaced = before !== undefined && before.entry.version !== entry.version;
      let one = isReplaced ? undefined : before;
      if (!one) {
        one = {
          entry,
          opened: null,
          rests: new Map(),
          rested: 0,
          told: null,
          saved: null,
          isBehind: false,
          known: new Set(),
        };
        if (isReplaced) {
          close(before);
          // The store is cleared only of what this process knew of the credential before: another rest is the new one's,
          // written by another process.
          const stored = entry.rest;
          if (stored ? before.known.has(stored.until) : stored === undefined && before.told) {
            if (stored) one.known.add(stored.until);
            one.told = one.saved = "replaced";
            tell(one, null);
          }
        }
      }
      one.entry = entry;
      next.set(entry.id, one);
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
      for (const one of members.values()) if (one.isBehind) tellInForce(one);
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

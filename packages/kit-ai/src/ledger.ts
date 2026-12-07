// The cost ledger. A paid call is RESERVED before it is made (an upper estimate, atomically per feature key, so two workers
// cannot both see room for the last call) and SETTLED after with what it really cost. Ceilings are compared against
// reserved + settled, so a call in flight counts. The interface is what assistants need; `createMemoryLedger` serves tests
// and development, `createPostgresLedger` (`@tropicalhubtech/kit-ai/postgres`) serves production.

export interface FeatureDefaults {
  enabled: boolean;
  monthlyCeilingUsdMicros: number;
  /** Most one scope (a conversation, a document) may cost in total. */
  scopeCeilingUsdMicros: number;
  /** Calls one subject (a person) may make per hour and per day. */
  subjectHourlyLimit: number;
  subjectDailyLimit: number;
}

export interface FeatureSwitch extends FeatureDefaults {
  key: string;
  /** Model the admin chose; null means the provider's default. */
  model: string | null;
  /** Counts the admin's saves; hand it back as `expectedLockVersion` so two admins cannot overwrite each other. */
  lockVersion: number;
}

export type FeaturePatch = Partial<Omit<FeatureSwitch, "key" | "lockVersion">>;

export interface UpdateOptions {
  /** Apply only if the switch is still at this `lockVersion` (what the admin's screen read). */
  expectedLockVersion?: number;
}
export type UpdateResult =
  | { ok: true; lockVersion: number }
  | { ok: false; reason: "not_found" | "conflict" };

/** Who to forget: rows of a scope (a conversation) and/or of a subject (a person) lose that link, never their cost. */
export interface DetachInput {
  scope?: string;
  subject?: string;
}

export interface ReserveInput {
  featureKey: string;
  /** `message:<id>`, `probe:<id>`: the same work never reserves twice. */
  reference: string;
  /** What the cost accumulates against besides the month (a conversation id). */
  scope: string | null;
  /** Who is asking (a person id), for the per-subject limits. */
  subject: string | null;
  model: string;
  estimatedMicros: number;
  /** A probe runs even while the feature is off (the admin tests before turning it on). */
  requireEnabled: boolean;
}

export type ReserveRefusal = "disabled" | "monthly" | "scope" | "rate_limited" | "duplicate";
export type ReserveResult = { ok: true; usageId: string } | { ok: false; reason: ReserveRefusal };

export interface SettleInput {
  outcome: "ok" | "failed";
  inputTokens: number;
  outputTokens: number;
  costUsdMicros: number;
}

export interface CostLedger {
  /** Creates the switch with these first values when the key does not exist yet (never overwrites an admin's choice). */
  ensure(key: string, defaults: FeatureDefaults): Promise<void>;
  getSwitch(key: string): Promise<FeatureSwitch | null>;
  /** The admin's changes: switch on or off, model, ceilings. Every applied change bumps `lockVersion`. */
  update(key: string, patch: FeaturePatch, options?: UpdateOptions): Promise<UpdateResult>;
  reserve(input: ReserveInput): Promise<ReserveResult>;
  /** Writes what the call really cost over the reservation. Only a still-reserved row changes, so settling twice is harmless. */
  settle(usageId: string, result: SettleInput): Promise<void>;
  monthSpentMicros(key: string): Promise<number>;
  /** Calls (any outcome) this feature reserved since the day began (the ledger's time zone): the admin screen's "calls today". */
  callsToday(key: string): Promise<number>;
  /**
   * LGPD: when an owner (a person, a conversation) is erased, clears the scope and/or subject on their usage rows so nothing
   * points at them any more. The cost stays in the month's total. Returns the rows changed. Give at least one of the two.
   */
  detach(input: DetachInput): Promise<number>;
}

interface UsageRow {
  id: string;
  featureKey: string;
  reference: string;
  scope: string | null;
  subject: string | null;
  cost: number;
  outcome: "reserved" | "ok" | "failed";
  at: number;
}

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

/** In-memory ledger with the same rules as the Postgres one (months are UTC calendar months). Single process only. */
export function createMemoryLedger(options: { now?: () => number } = {}): CostLedger {
  const now = options.now ?? Date.now;
  const switches = new Map<string, FeatureSwitch>();
  const rows: UsageRow[] = [];
  const monthOf = (at: number): string => new Date(at).toISOString().slice(0, 7);
  let nextId = 1;
  const spent = (match: (row: UsageRow) => boolean): number =>
    rows.reduce((sum, row) => (match(row) ? sum + row.cost : sum), 0);
  return {
    async ensure(key, defaults) {
      if (!switches.has(key)) switches.set(key, { key, model: null, lockVersion: 0, ...defaults });
    },
    async getSwitch(key) {
      const found = switches.get(key);
      return found ? { ...found } : null;
    },
    async update(key, patch, options = {}) {
      const found = switches.get(key);
      if (!found) return { ok: false, reason: "not_found" };
      if (
        options.expectedLockVersion !== undefined &&
        options.expectedLockVersion !== found.lockVersion
      )
        return { ok: false, reason: "conflict" };
      const lockVersion = found.lockVersion + 1;
      switches.set(key, { ...found, ...patch, lockVersion });
      return { ok: true, lockVersion };
    },
    async reserve(input) {
      const feature = switches.get(input.featureKey);
      if (!feature || (input.requireEnabled && !feature.enabled))
        return { ok: false, reason: "disabled" };
      const at = now();
      const month = monthOf(at);
      if (
        spent((row) => row.featureKey === input.featureKey && monthOf(row.at) === month) +
          input.estimatedMicros >
        feature.monthlyCeilingUsdMicros
      )
        return { ok: false, reason: "monthly" };
      if (
        input.scope !== null &&
        spent((row) => row.scope === input.scope) + input.estimatedMicros >
          feature.scopeCeilingUsdMicros
      )
        return { ok: false, reason: "scope" };
      if (input.subject !== null) {
        const calls = (window: number) =>
          rows.filter(
            (row) =>
              row.featureKey === input.featureKey &&
              row.subject === input.subject &&
              row.at > at - window,
          ).length;
        if (
          calls(HOUR_MS) >= feature.subjectHourlyLimit ||
          calls(DAY_MS) >= feature.subjectDailyLimit
        )
          return { ok: false, reason: "rate_limited" };
      }
      if (
        rows.some((row) => row.featureKey === input.featureKey && row.reference === input.reference)
      )
        return { ok: false, reason: "duplicate" };
      const id = String(nextId++);
      rows.push({
        id,
        featureKey: input.featureKey,
        reference: input.reference,
        scope: input.scope,
        subject: input.subject,
        cost: input.estimatedMicros,
        outcome: "reserved",
        at,
      });
      return { ok: true, usageId: id };
    },
    async settle(usageId, result) {
      const row = rows.find((candidate) => candidate.id === usageId);
      if (row && row.outcome === "reserved") {
        row.outcome = result.outcome;
        row.cost = result.costUsdMicros;
      }
    },
    async monthSpentMicros(key) {
      const month = monthOf(now());
      return spent((row) => row.featureKey === key && monthOf(row.at) === month);
    },
    async callsToday(key) {
      const day = new Date(now()).toISOString().slice(0, 10);
      return rows.filter(
        (row) => row.featureKey === key && new Date(row.at).toISOString().slice(0, 10) === day,
      ).length;
    },
    async detach(input) {
      let changed = 0;
      for (const row of rows) {
        const hit =
          (input.scope !== undefined && row.scope === input.scope) ||
          (input.subject !== undefined && row.subject === input.subject);
        if (!hit) continue;
        if (input.scope !== undefined && row.scope === input.scope) row.scope = null;
        if (input.subject !== undefined && row.subject === input.subject) row.subject = null;
        changed++;
      }
      return changed;
    },
  };
}

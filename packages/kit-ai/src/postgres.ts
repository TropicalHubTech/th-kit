import type { SQL } from "bun";
import type { ListedModel, ModelListStore } from "./catalog.ts";
import type { CostLedger, FeatureSwitch, ReserveResult, UpdateResult } from "./ledger.ts";

// The Postgres ledger. Reservation runs in a transaction holding an advisory lock per feature key and one per scope (which several
// features may share), so the ceiling checks and the insert cannot interleave across workers. Schema: `sql/ai-ledger.sql` (shipped in the package).

export interface SqlRunner {
  query<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<T[]>;
}
export interface Transactional extends SqlRunner {
  transaction<T>(run: (tx: SqlRunner) => Promise<T>): Promise<T>;
}

/** Adapts a Bun `SQL` pool. */
export const fromBunSql = (sql: SQL): Transactional => ({
  query: async <T>(text: string, params: unknown[] = []) =>
    (await sql.unsafe(text, params as never[])) as unknown as T[],
  transaction: (run) =>
    sql.begin((tx) =>
      run({
        query: async <T>(text: string, params: unknown[] = []) =>
          (await tx.unsafe(text, params as never[])) as unknown as T[],
      }),
    ),
});

export interface PostgresLedgerOptions {
  /** IANA zone in which a "month" starts (the one on the owner's statement). Default UTC. */
  monthTimeZone?: string;
}

const MONTH = (zone: string) =>
  `date_trunc('month', now() AT TIME ZONE ${zone}) AT TIME ZONE ${zone}`;

export function createPostgresLedger(
  db: Transactional,
  options: PostgresLedgerOptions = {},
): CostLedger {
  const zone = options.monthTimeZone ?? "UTC";
  const monthStart = (param: string) => MONTH(param);
  const asNumber = (value: unknown): number => Number(value ?? 0);

  async function readSwitch(runner: SqlRunner, key: string): Promise<FeatureSwitch | null> {
    const [row] = await runner.query<{
      key: string;
      enabled: boolean;
      model: string | null;
      monthly: string | number;
      scope: string | number;
      hourly: number;
      daily: number;
      lock: number;
    }>(
      `SELECT key, enabled, model, monthly_ceiling_usd_micros AS monthly, scope_ceiling_usd_micros AS scope,
              subject_hourly_limit AS hourly, subject_daily_limit AS daily, lock_version AS lock FROM ai_features WHERE key = $1`,
      [key],
    );
    return row
      ? {
          key: row.key,
          enabled: row.enabled,
          model: row.model,
          monthlyCeilingUsdMicros: asNumber(row.monthly),
          scopeCeilingUsdMicros: asNumber(row.scope),
          subjectHourlyLimit: row.hourly,
          subjectDailyLimit: row.daily,
          lockVersion: asNumber(row.lock),
        }
      : null;
  }

  return {
    async ensure(key, defaults) {
      await db.query(
        `INSERT INTO ai_features (key, enabled, monthly_ceiling_usd_micros, scope_ceiling_usd_micros, subject_hourly_limit, subject_daily_limit)
         VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (key) DO NOTHING`,
        [
          key,
          defaults.enabled,
          defaults.monthlyCeilingUsdMicros,
          defaults.scopeCeilingUsdMicros,
          defaults.subjectHourlyLimit,
          defaults.subjectDailyLimit,
        ],
      );
    },
    getSwitch: (key) => readSwitch(db, key),
    async update(key, patch, options = {}): Promise<UpdateResult> {
      const rows = await db.query<{ lock: number }>(
        `UPDATE ai_features SET
           enabled = coalesce($2::boolean, enabled),
           model = CASE WHEN $3::boolean THEN $4 ELSE model END,
           monthly_ceiling_usd_micros = coalesce($5::bigint, monthly_ceiling_usd_micros),
           scope_ceiling_usd_micros = coalesce($6::bigint, scope_ceiling_usd_micros),
           subject_hourly_limit = coalesce($7::integer, subject_hourly_limit),
           subject_daily_limit = coalesce($8::integer, subject_daily_limit),
           lock_version = lock_version + 1,
           updated_at = now()
         WHERE key = $1 AND ($9::integer IS NULL OR lock_version = $9::integer)
         RETURNING lock_version AS lock`,
        [
          key,
          patch.enabled ?? null,
          patch.model !== undefined,
          patch.model ?? null,
          patch.monthlyCeilingUsdMicros ?? null,
          patch.scopeCeilingUsdMicros ?? null,
          patch.subjectHourlyLimit ?? null,
          patch.subjectDailyLimit ?? null,
          options.expectedLockVersion ?? null,
        ],
      );
      if (rows[0]) return { ok: true, lockVersion: asNumber(rows[0].lock) };
      const exists = await db.query("SELECT 1 FROM ai_features WHERE key = $1", [key]);
      return { ok: false, reason: exists.length > 0 ? "conflict" : "not_found" };
    },
    reserve(input): Promise<ReserveResult> {
      return db.transaction(async (tx) => {
        await tx.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
          `ai_usage:${input.featureKey}`,
        ]);
        // Always after the feature's, so two reservations never wait for each other.
        if (input.scope !== null)
          await tx.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`ai_scope:${input.scope}`]);
        const feature = await readSwitch(tx, input.featureKey);
        if (!feature || (input.requireEnabled && !feature.enabled))
          return { ok: false, reason: "disabled" } as const;
        const [month] = await tx.query<{ spent: string | number }>(
          `SELECT coalesce(sum(cost_usd_micros), 0) AS spent FROM ai_usage WHERE feature_key = $1 AND created_at >= ${monthStart("$2")}`,
          [input.featureKey, zone],
        );
        if (asNumber(month?.spent) + input.estimatedMicros > feature.monthlyCeilingUsdMicros)
          return { ok: false, reason: "monthly" } as const;
        if (input.scope !== null) {
          const [scope] = await tx.query<{ spent: string | number }>(
            "SELECT coalesce(sum(cost_usd_micros), 0) AS spent FROM ai_usage WHERE scope = $1",
            [input.scope],
          );
          if (asNumber(scope?.spent) + input.estimatedMicros > feature.scopeCeilingUsdMicros)
            return { ok: false, reason: "scope" } as const;
        }
        if (input.subject !== null) {
          const [calls] = await tx.query<{ hourly: number; daily: number }>(
            `SELECT count(*) FILTER (WHERE created_at > now() - interval '1 hour')::int AS hourly, count(*)::int AS daily
             FROM ai_usage WHERE feature_key = $1 AND subject = $2 AND created_at > now() - interval '1 day'`,
            [input.featureKey, input.subject],
          );
          if (
            (calls?.hourly ?? 0) >= feature.subjectHourlyLimit ||
            (calls?.daily ?? 0) >= feature.subjectDailyLimit
          )
            return { ok: false, reason: "rate_limited" } as const;
        }
        const [row] = await tx.query<{ id: string }>(
          `INSERT INTO ai_usage (feature_key, scope, subject, reference, model, cost_usd_micros) VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (feature_key, reference) DO NOTHING RETURNING id::text AS id`,
          [
            input.featureKey,
            input.scope,
            input.subject,
            input.reference,
            input.model,
            input.estimatedMicros,
          ],
        );
        return row
          ? ({ ok: true, usageId: row.id } as const)
          : ({ ok: false, reason: "duplicate" } as const);
      });
    },
    async settle(usageId, result) {
      await db.query(
        `UPDATE ai_usage SET outcome = $2, input_tokens = $3, output_tokens = $4, cost_usd_micros = $5, settled_at = now()
         WHERE id = $1::bigint AND outcome = 'reserved'`,
        [usageId, result.outcome, result.inputTokens, result.outputTokens, result.costUsdMicros],
      );
    },
    async monthSpentMicros(key) {
      const [row] = await db.query<{ spent: string | number }>(
        `SELECT coalesce(sum(cost_usd_micros), 0) AS spent FROM ai_usage WHERE feature_key = $1 AND created_at >= ${monthStart("$2")}`,
        [key, zone],
      );
      return asNumber(row?.spent);
    },
    async callsToday(key) {
      const [row] = await db.query<{ calls: number }>(
        `SELECT count(*)::int AS calls FROM ai_usage WHERE feature_key = $1
           AND created_at >= date_trunc('day', now() AT TIME ZONE $2) AT TIME ZONE $2`,
        [key, zone],
      );
      return row?.calls ?? 0;
    },
    async detach(input) {
      const rows = await db.query(
        `UPDATE ai_usage SET
           scope = CASE WHEN $1::text IS NOT NULL AND scope = $1 THEN NULL ELSE scope END,
           subject = CASE WHEN $2::text IS NOT NULL AND subject = $2 THEN NULL ELSE subject END
         WHERE ($1::text IS NOT NULL AND scope = $1) OR ($2::text IS NOT NULL AND subject = $2)
         RETURNING id`,
        [input.scope ?? null, input.subject ?? null],
      );
      return rows.length;
    },
  };
}

/** The last good model list of each provider, shared between processes. Schema: `sql/ai-models.sql`. */
export function createPostgresModelListStore(db: SqlRunner): ModelListStore {
  return {
    async load(key) {
      const [row] = await db.query<{ models: ListedModel[] | string; fetched: string | number }>(
        `SELECT models, (extract(epoch FROM fetched_at) * 1000)::bigint AS fetched
         FROM ai_model_lists WHERE key = $1`,
        [key],
      );
      if (!row) return null;
      const models =
        typeof row.models === "string" ? (JSON.parse(row.models) as ListedModel[]) : row.models;
      return { models, fetchedAt: Number(row.fetched) };
    },
    async save(key, list) {
      // An older read that arrives late does not replace a newer one.
      await db.query(
        `INSERT INTO ai_model_lists (key, models, fetched_at)
         VALUES ($1, $2::text::jsonb, to_timestamp($3::bigint / 1000.0))
         ON CONFLICT (key) DO UPDATE SET models = excluded.models, fetched_at = excluded.fetched_at
         WHERE ai_model_lists.fetched_at <= excluded.fetched_at`,
        [key, JSON.stringify(list.models), list.fetchedAt],
      );
    },
    async delete(key) {
      await db.query("DELETE FROM ai_model_lists WHERE key = $1", [key]);
    },
  };
}

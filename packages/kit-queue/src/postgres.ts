import type { SQL } from "bun";
import {
  systemClock,
  type Clock,
  type EnqueueResult,
  type JobInspection,
  type JobRecord,
  type JobStatus,
  type NewJob,
  type QueueConnection,
  type QueueDriver,
  type QueueStore,
  type RecoveredJob,
  type SqlRunner,
  type JobDefinition,
} from "./types.ts";
import { enqueue, type EnqueueOptions } from "./enqueue.ts";

// The Postgres store. Table, indexes and the NOTIFY trigger: `sql/queue.sql` (shipped in the package, idempotent).

export interface PostgresClient extends SqlRunner {
  listen?(
    channel: string,
    onNotify: (payload: string) => void,
  ): Promise<{ unlisten(): Promise<void> | void }>;
  close?(): Promise<void> | void;
}

/** Adapts a Bun `SQL` pool or transaction (`sql.begin(async (tx) => ...)`). */
export const fromBunSql = (sql: SQL): PostgresClient => ({
  query: async <T>(text: string, params: unknown[] = []) =>
    (await sql.unsafe(text, params as never[])) as unknown as T[],
  listen: async (channel, onNotify) => {
    const subscription = await sql.listen(channel, onNotify);
    return { unlisten: () => subscription.unlisten() };
  },
  close: () => sql.close(),
});

const CLAIM_ATTEMPTS = 3;

const iso = (value: unknown): Date => new Date(value as string);

function parsePayload(value: unknown): unknown {
  return typeof value === "string" ? JSON.parse(value) : value;
}

function toRecord(row: Record<string, unknown>): JobRecord {
  return {
    id: String(row.id),
    queue: String(row.queue),
    kind: String(row.kind),
    payload: parsePayload(row.payload),
    attempts: Number(row.attempts),
    maxAttempts: Number(row.max_attempts),
  };
}

/** Elements as one JSON text parameter (the text cast: a JSON string bound straight to jsonb is stored as a string scalar): no escaping, no driver-specific array binding. */
const textList = (index: number) =>
  `ARRAY(SELECT jsonb_array_elements_text(($${index}::text)::jsonb))`;

const RECORD_COLUMNS =
  "id::text AS id, queue, kind, payload::text AS payload, attempts, max_attempts";

export interface PostgresStoreOptions {
  /** Only for tests: every time comparison uses this clock instead of the database's. Leave it out in production. */
  clock?: Clock;
}

export function createPostgresStore(db: SqlRunner, options: PostgresStoreOptions = {}): QueueStore {
  // One optional "now" parameter in every statement: null means the database clock (the right one when several machines share the queue).
  const now = () => (options.clock ? options.clock.now().toISOString() : null);
  const NOW = (index: number) => `COALESCE($${index}::timestamptz, now())`;
  const owned = (rows: unknown[]) => rows.length === 1;

  return {
    async enqueue(job: NewJob): Promise<EnqueueResult> {
      const key = job.idempotencyKey ?? null;
      const values = [
        job.queue,
        job.kind,
        JSON.stringify(job.payload ?? {}),
        job.priority ?? 0,
        job.runAt?.toISOString() ?? null,
        now(),
        job.maxAttempts,
        key,
        job.concurrencyKey ?? null,
      ];
      if (job.dedupe) {
        const [result] = await db.query<{ id: string; created: boolean }>(
          `SELECT job_id::text AS id, is_new AS created FROM enqueue_job_deduped(
             $1, $2, ($3::text)::jsonb, $4::int, COALESCE($5::timestamptz, ${NOW(6)}), $7::int, $8, $9, $10::boolean)`,
          [...values, job.dedupe === "active"],
        );
        if (!result?.id) throw new Error("enqueue_job_deduped returned no job");
        return { id: result.id, created: result.created };
      }
      const [inserted] = await db.query<{ id: string }>(
        `INSERT INTO jobs (queue, kind, payload, priority, run_at, max_attempts, idempotency_key, concurrency_key)
         VALUES ($1, $2, ($3::text)::jsonb, $4, COALESCE($5::timestamptz, ${NOW(6)}), $7, $8, $9)
         ON CONFLICT (queue, idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING
         RETURNING id::text AS id`,
        values,
      );
      if (inserted) return { id: inserted.id, created: true };
      const [existing] = await db.query<{ id: string }>(
        "SELECT id::text AS id FROM jobs WHERE queue = $1 AND idempotency_key = $2",
        [job.queue, key],
      );
      if (!existing)
        throw new Error(
          "enqueue conflicted on an idempotency key but the job is gone (purged between statements)",
        );
      return { id: existing.id, created: false };
    },

    async claim({ queue, workerId, kinds, limit }) {
      if (kinds.length === 0 || limit <= 0) return [];
      // One round trip: pick (SKIP LOCKED) and mark running in a single statement. MATERIALIZED makes the planner lock exactly `limit` rows.
      // A keyed job is claimable only when no job of its key runs and it is the first one waiting, so one statement takes at most one
      // per key and a second claimer, which still sees that first one queued, takes none.
      const statement = `WITH picked AS MATERIALIZED (
           SELECT id FROM jobs q
            WHERE queue = $1 AND status = 'queued' AND run_at <= ${NOW(5)} AND kind = ANY(${textList(3)})
              AND (concurrency_key IS NULL OR (
                NOT EXISTS (SELECT 1 FROM jobs r
                             WHERE r.queue = q.queue AND r.concurrency_key = q.concurrency_key AND r.status = 'running')
                AND NOT EXISTS (SELECT 1 FROM jobs e
                             WHERE e.queue = q.queue AND e.concurrency_key = q.concurrency_key AND e.status = 'queued'
                               AND e.run_at <= ${NOW(5)} AND e.kind = ANY(${textList(3)})
                               AND (e.priority, e.run_at, e.id) < (q.priority, q.run_at, q.id))))
            ORDER BY priority, run_at, id
            FOR UPDATE SKIP LOCKED
            LIMIT $4::int)
         UPDATE jobs SET status = 'running', locked_at = ${NOW(5)}, locked_by = $2, attempts = attempts + 1, updated_at = ${NOW(5)}
          WHERE id IN (SELECT id FROM picked)
         RETURNING ${RECORD_COLUMNS}`;
      for (let attempt = 1; ; attempt++) {
        try {
          const rows = await db.query<Record<string, unknown>>(statement, [
            queue,
            workerId,
            JSON.stringify(kinds),
            limit,
            now(),
          ]);
          return rows.map(toRecord).sort((a, b) => Number(a.id) - Number(b.id));
        } catch (error) {
          // A job of the same key was claimed in between (the unique index refused the whole statement): pick again.
          // Bun.sql keeps the SQLSTATE in `errno`, other clients in `code`.
          const { errno, code } = error as { errno?: unknown; code?: unknown };
          if (errno !== "23505" && code !== "23505") throw error;
          if (attempt >= CLAIM_ATTEMPTS) return [];
        }
      }
    },

    async renewLeases(ids, workerId) {
      if (ids.length === 0) return [];
      const rows = await db.query<{ id: string }>(
        `UPDATE jobs SET locked_at = ${NOW(3)}
          WHERE id = ANY(ARRAY(SELECT jsonb_array_elements_text(($1::text)::jsonb)::bigint)) AND locked_by = $2 AND status = 'running'
         RETURNING id::text AS id`,
        [JSON.stringify(ids), workerId, now()],
      );
      return rows.map((row) => row.id);
    },

    async complete(id, workerId, { clearPayload }) {
      return owned(
        await db.query(
          `UPDATE jobs SET status = 'succeeded', finished_at = ${NOW(4)}, locked_at = NULL, locked_by = NULL, last_error = NULL,
                  payload = CASE WHEN $3::boolean THEN '{}'::jsonb ELSE payload END, updated_at = ${NOW(4)}
            WHERE id = $1::bigint AND locked_by = $2 AND status = 'running' RETURNING 1`,
          [id, workerId, clearPayload, now()],
        ),
      );
    },

    async requeue(id, workerId, delayMs, error) {
      return owned(
        await db.query(
          `UPDATE jobs SET status = 'queued', locked_at = NULL, locked_by = NULL, last_error = $3,
                  run_at = ${NOW(5)} + ($4::double precision * interval '1 millisecond'), updated_at = ${NOW(5)}
            WHERE id = $1::bigint AND locked_by = $2 AND status = 'running' RETURNING 1`,
          [id, workerId, error, Math.max(0, Math.round(delayMs)), now()],
        ),
      );
    },

    async fail(id, workerId, error, { clearPayload }) {
      return owned(
        await db.query(
          `UPDATE jobs SET status = 'failed', finished_at = ${NOW(5)}, locked_at = NULL, locked_by = NULL, last_error = $3,
                  payload = CASE WHEN $4::boolean THEN '{}'::jsonb ELSE payload END, updated_at = ${NOW(5)}
            WHERE id = $1::bigint AND locked_by = $2 AND status = 'running' RETURNING 1`,
          [id, workerId, error, clearPayload, now()],
        ),
      );
    },

    async release(id, workerId) {
      return owned(
        await db.query(
          `UPDATE jobs SET status = 'queued', locked_at = NULL, locked_by = NULL, attempts = GREATEST(attempts - 1, 0),
                  run_at = ${NOW(3)}, updated_at = ${NOW(3)}
            WHERE id = $1::bigint AND locked_by = $2 AND status = 'running' RETURNING 1`,
          [id, workerId, now()],
        ),
      );
    },

    async recoverStale(leaseMs, sensitiveKinds = [], attemptLimits = {}) {
      const limit = "COALESCE((($4::text)::jsonb ->> kind)::int, max_attempts)";
      const rows = await db.query<{ id: string; kind: string; status: JobStatus }>(
        `UPDATE jobs
            SET status = CASE WHEN attempts < ${limit} THEN 'queued' ELSE 'failed' END,
                finished_at = CASE WHEN attempts < ${limit} THEN NULL ELSE ${NOW(2)} END,
                run_at = CASE WHEN attempts < ${limit} THEN ${NOW(2)} ELSE run_at END,
                payload = CASE WHEN attempts >= ${limit} AND kind = ANY(${textList(3)}) THEN '{}'::jsonb ELSE payload END,
                locked_at = NULL, locked_by = NULL, last_error = 'Error: lease_expired', updated_at = ${NOW(2)}
          WHERE status = 'running' AND locked_at < ${NOW(2)} - ($1::double precision * interval '1 millisecond')
         RETURNING id::text AS id, kind, status`,
        [leaseMs, now(), JSON.stringify(sensitiveKinds), JSON.stringify(attemptLimits)],
      );
      return rows.map((row): RecoveredJob => ({
        id: row.id,
        kind: row.kind,
        outcome: row.status === "queued" ? "requeued" : "dead",
      }));
    },

    async retryDead(id) {
      return owned(
        await db.query(
          `UPDATE jobs SET status = 'queued', attempts = 0, finished_at = NULL, run_at = ${NOW(2)}, last_error = NULL, updated_at = ${NOW(2)}
            WHERE id = $1::bigint AND status = 'failed' RETURNING 1`,
          [id, now()],
        ),
      );
    },

    async countUnhandled(handledKinds) {
      const rows = await db.query<{ kind: string; queue: string; count: number }>(
        `SELECT kind, queue, count(*)::int AS count FROM jobs
          WHERE status = 'queued' AND NOT (kind = ANY(${textList(1)})) GROUP BY kind, queue`,
        [JSON.stringify(handledKinds)],
      );
      return rows.map((row) => ({ kind: row.kind, queue: row.queue, count: Number(row.count) }));
    },

    async purgeFinished(retention) {
      let total = 0;
      for (;;) {
        const rows = await db.query(
          `DELETE FROM jobs WHERE id IN (
             SELECT id FROM jobs
              WHERE (status = 'succeeded' AND finished_at < ${NOW(3)} - ($1::int * interval '1 day'))
                 OR (status = 'failed' AND finished_at < ${NOW(3)} - ($2::int * interval '1 day'))
              LIMIT 1000) RETURNING 1`,
          [retention.succeededDays, retention.failedDays, now()],
        );
        total += rows.length;
        if (rows.length < 1000) return total;
      }
    },

    async inspect(id) {
      const [row] = await db.query<Record<string, unknown>>(
        `SELECT ${RECORD_COLUMNS}, status, run_at, finished_at, locked_by, last_error, idempotency_key, concurrency_key
           FROM jobs WHERE id = $1::bigint`,
        [id],
      );
      if (!row) return null;
      return {
        ...toRecord(row),
        status: row.status as JobStatus,
        runAt: iso(row.run_at),
        finishedAt: row.finished_at ? iso(row.finished_at) : null,
        lockedBy: (row.locked_by as string | null) ?? null,
        lastError: (row.last_error as string | null) ?? null,
        idempotencyKey: (row.idempotency_key as string | null) ?? null,
        concurrencyKey: (row.concurrency_key as string | null) ?? null,
      } satisfies JobInspection;
    },
  };
}

export interface PostgresDriverOptions {
  /** A connection string: each queue gets its own pool. Give this or `connect`. */
  url?: string;
  /** Opens a pool of at most `max` connections (the escape hatch for custom TLS, tests, instrumentation). */
  connect?: (max: number) => PostgresClient;
  clock?: Clock;
  /** Pool for the listener, the lease sweep, retention and recurring ticks. Default 3. */
  systemPoolSize?: number;
}

/**
 * One pool per queue, sized `slots + 1` (the heartbeat and the final state update never wait behind the handlers' own queries),
 * and one system pool. A slow queue (an external API) can only exhaust its own connections; `default` keeps moving.
 */
export function createPostgresDriver(options: PostgresDriverOptions): QueueDriver {
  const connect =
    options.connect ??
    ((max: number) => {
      if (!options.url) throw new Error("createPostgresDriver: give url or connect.");
      return fromBunSql(new Bun.SQL(options.url, { max }));
    });
  const pools: PostgresClient[] = [];
  const clock = options.clock ?? systemClock;
  const open = (max: number): QueueConnection => {
    const pool = connect(max);
    pools.push(pool);
    return { store: createPostgresStore(pool, options.clock ? { clock } : {}), db: pool };
  };
  return {
    openQueue: (_queue, slots) => open(slots + 1),
    openSystem() {
      const connection = open(options.systemPoolSize ?? 3);
      const pool = pools[pools.length - 1] as PostgresClient;
      const listen = pool.listen?.bind(pool);
      if (listen)
        connection.store.listen = async (onWake) => {
          const subscription = await listen("jobs", onWake);
          return { close: () => subscription.unlisten() };
        };
      return connection;
    },
    async close() {
      await Promise.all(pools.splice(0).map(async (pool) => pool.close?.()));
    },
  };
}

/**
 * Enqueues through any SQL runner, typically a transaction, so the job exists exactly when the caller's change committed:
 * `await sql.begin(async (tx) => { ...; await enqueueJob(fromBunSql(tx), sendReceipt, { orderId }); })`.
 */
export const enqueueJob = <P>(
  db: SqlRunner,
  job: JobDefinition<P, unknown>,
  payload: P,
  options?: EnqueueOptions,
): Promise<EnqueueResult> => enqueue(createPostgresStore(db), job, payload, options);

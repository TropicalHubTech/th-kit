import type { SQL } from "bun";
import { ConcurrencyError } from "./errors.ts";
import type { EventStore } from "./store.ts";
import type { EventPayload, WorkflowEvent } from "./types.ts";

// The Postgres event store. Table, primary key and the immutability triggers: `sql/workflow-events.sql` (shipped, idempotent).

/** The smallest SQL surface the store needs. `fromBunSql` adapts a Bun `SQL` pool. */
export interface SqlRunner {
  query<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<T[]>;
}

export const fromBunSql = (sql: SQL): SqlRunner => ({
  query: async <T>(text: string, params: unknown[] = []) =>
    (await sql.unsafe(text, params as never[])) as unknown as T[],
});

/** True for the duplicate-key error (SQLSTATE 23505). Bun.sql exposes the SQLSTATE as `errno`. */
export function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && "errno" in error && error.errno === "23505";
}

/** Applies the table and triggers (idempotent). Call once at boot. */
export async function migrateWorkflowEvents(db: SqlRunner): Promise<void> {
  await db.query(await Bun.file(new URL("../sql/workflow-events.sql", import.meta.url)).text());
}

interface Row {
  run_id: string;
  seq: number;
  at: string;
  payload: string | object;
}

const toEvent = (row: Row): WorkflowEvent => {
  const payload = typeof row.payload === "string" ? JSON.parse(row.payload) : row.payload;
  return {
    ...(payload as EventPayload),
    runId: row.run_id,
    seq: Number(row.seq),
    at: new Date(row.at).toISOString(),
  };
};

export function createPostgresEventStore(
  db: SqlRunner,
  options: { now?: () => Date } = {},
): EventStore {
  const now = options.now ?? (() => new Date());
  return {
    async load(runId) {
      const rows = await db.query<Row>(
        "SELECT run_id, seq, at::text AS at, payload::text AS payload FROM workflow_events WHERE run_id = $1 ORDER BY seq",
        [runId],
      );
      return rows.map(toEvent);
    },

    async append(runId, expectedLastSeq, payloads) {
      if (payloads.length === 0) {
        const [tail] = await db.query<{ last: number }>(
          "SELECT COALESCE(MAX(seq), 0)::int AS last FROM workflow_events WHERE run_id = $1",
          [runId],
        );
        if (Number(tail?.last ?? 0) !== expectedLastSeq) throw new ConcurrencyError(runId);
        return [];
      }
      const at = now().toISOString();
      // One statement: the rows go in only if the log's tail is exactly `expectedLastSeq` (so no gap can open), and the
      // primary key rejects a writer that raced to the same seq. Either way nothing is half written.
      let inserted: { seq: number }[];
      try {
        inserted = await db.query<{ seq: number }>(
          `INSERT INTO workflow_events (run_id, seq, type, at, payload)
           SELECT $1, $2::int + item.ordinality::int, item.value->>'type', $4::timestamptz, item.value
             FROM jsonb_array_elements(($3::text)::jsonb) WITH ORDINALITY AS item(value, ordinality)
            WHERE (SELECT COALESCE(MAX(seq), 0) FROM workflow_events WHERE run_id = $1) = $2::int
           RETURNING seq`,
          [runId, expectedLastSeq, JSON.stringify(payloads), at],
        );
      } catch (error) {
        if (isUniqueViolation(error)) throw new ConcurrencyError(runId);
        throw error;
      }
      if (inserted.length !== payloads.length) throw new ConcurrencyError(runId);
      return payloads.map((payload, index) => ({
        ...structuredClone(payload),
        runId,
        seq: expectedLastSeq + index + 1,
        at,
      }));
    },

    async listRunIds() {
      const rows = await db.query<{ run_id: string }>(
        "SELECT DISTINCT run_id FROM workflow_events ORDER BY run_id",
      );
      return rows.map((row) => row.run_id);
    },
  };
}

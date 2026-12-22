import type { SQL } from "bun";
import { ConcurrencyError, TranscriptScopeError } from "./errors.ts";
import type { EventStore } from "./store.ts";
import type { TranscriptEntry, TranscriptRecord, TranscriptStore } from "./transcript.ts";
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

/**
 * `value` as JSON text that `jsonb` accepts. Postgres refuses a NUL and half of a surrogate pair (an emoji cut in the middle), which
 * `JSON.stringify` writes as escapes: each becomes the replacement character. Text from a model or another system may carry them, and
 * refusing the write would lose the record of something that already happened.
 */
function toJsonbText(value: unknown): string {
  return JSON.stringify(value).replace(/\\(?:u(?:0000|d[89a-f][0-9a-f]{2})|.)/g, (escape) =>
    /^\\u(?:0000|d)/.test(escape) ? "\\ufffd" : escape,
  );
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
      const text = toJsonbText(payloads);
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
          [runId, expectedLastSeq, text, at],
        );
      } catch (error) {
        if (isUniqueViolation(error)) throw new ConcurrencyError(runId);
        throw error;
      }
      if (inserted.length !== payloads.length) throw new ConcurrencyError(runId);
      // Read back from what was sent, so the caller goes on with exactly what a later load gives.
      return (JSON.parse(text) as EventPayload[]).map((payload, index) => ({
        ...payload,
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

/** Applies the transcript table and its immutability triggers (idempotent). Call once at boot. */
export async function migrateWorkflowTranscript(db: SqlRunner): Promise<void> {
  await db.query(await Bun.file(new URL("../sql/workflow-transcript.sql", import.meta.url)).text());
}

interface TranscriptRow {
  run_id: string;
  seq: number;
  at: string;
  entry: string | object;
}

const toRecord = (row: TranscriptRow): TranscriptRecord => ({
  ...((typeof row.entry === "string" ? JSON.parse(row.entry) : row.entry) as TranscriptEntry),
  runId: row.run_id,
  seq: Number(row.seq),
  at: new Date(row.at).toISOString(),
});

/** Writers of one run are few, but each loser of a race tries again on the new tail: enough room for a burst. */
const TRANSCRIPT_WRITE_ATTEMPTS = 30;

export function createPostgresTranscriptStore(
  db: SqlRunner,
  options: { now?: () => Date } = {},
): TranscriptStore {
  const now = options.now ?? (() => new Date());
  return {
    async append(scope, runId, entries) {
      if (entries.length === 0) return [];
      const at = now().toISOString();
      for (let attempt = 1; ; attempt++) {
        // One statement: the rows go in after the run's tail, and only when no row of the run belongs to another scope. The primary
        // key rejects a writer that raced to the same seq, which is tried again on the new tail.
        let inserted: TranscriptRow[];
        try {
          inserted = await db.query<TranscriptRow>(
            `INSERT INTO workflow_transcript (run_id, seq, scope, type, at, entry)
             SELECT $1, tail.last + item.ordinality::int, $2, item.value->>'type', $4::timestamptz, item.value
               FROM (SELECT COALESCE(MAX(seq), 0)::int AS last FROM workflow_transcript WHERE run_id = $1) AS tail,
                    jsonb_array_elements(($3::text)::jsonb) WITH ORDINALITY AS item(value, ordinality)
              WHERE NOT EXISTS (SELECT 1 FROM workflow_transcript WHERE run_id = $1 AND scope <> $2)
             RETURNING run_id, seq, at::text AS at, entry::text AS entry`,
            [runId, scope, toJsonbText(entries), at],
          );
        } catch (error) {
          if (!isUniqueViolation(error) || attempt >= TRANSCRIPT_WRITE_ATTEMPTS) throw error;
          await Bun.sleep(Math.random() * attempt * 2);
          continue;
        }
        if (inserted.length !== entries.length) throw new TranscriptScopeError(runId);
        return inserted.map(toRecord).sort((left, right) => left.seq - right.seq);
      }
    },

    async load(scope, runId) {
      const rows = await db.query<TranscriptRow>(
        "SELECT run_id, seq, at::text AS at, entry::text AS entry FROM workflow_transcript WHERE run_id = $1 AND scope = $2 ORDER BY seq",
        [runId, scope],
      );
      return rows.map(toRecord);
    },

    async listRunIds(scope) {
      const rows = await db.query<{ run_id: string }>(
        "SELECT DISTINCT run_id FROM workflow_transcript WHERE scope = $1 ORDER BY run_id",
        [scope],
      );
      return rows.map((row) => row.run_id);
    },
  };
}

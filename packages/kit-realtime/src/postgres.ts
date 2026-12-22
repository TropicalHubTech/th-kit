import type { SQL } from "bun";
import type { NewEvent, Outbox, OutboxRow } from "./outbox.ts";

// The Postgres outbox. Table and trigger: `sql/realtime-outbox.sql` (shipped in the package; the same shape a production store already runs,
// so adopting it needs no migration there). Writers use `appendEvent` with the SAME transaction as their change.

export interface SqlRunner {
  query<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<T[]>;
}

export interface PostgresClient extends SqlRunner {
  listen?(
    channel: string,
    onNotify: (payload: string) => void,
  ): Promise<{ unlisten(): Promise<void> | void }>;
}

/** Adapts a Bun `SQL` pool (query and LISTEN). */
export const fromBunSql = (sql: SQL): PostgresClient => ({
  query: async <T>(text: string, params: unknown[] = []) =>
    (await sql.unsafe(text, params as never[])) as unknown as T[],
  listen: async (channel, onNotify) => {
    const subscription = await sql.listen(channel, onNotify);
    return { unlisten: () => subscription.unlisten() };
  },
});

const COLUMNS = "id::text AS id, channel, event, payload, created_at";

/** Some drivers give jsonb as JSON text, others already parsed: then a text is the payload itself, and not JSON. */
function payloadOf(value: unknown): unknown {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

function toRow(raw: Record<string, unknown>): OutboxRow {
  return {
    id: String(raw.id),
    channel: String(raw.channel),
    event: String(raw.event),
    payload: payloadOf(raw.payload),
    createdAt: new Date(raw.created_at as string).toISOString(),
  };
}

/** Writes an event with the caller's own transaction runner: it exists exactly when that change committed. */
export async function appendEvent(db: SqlRunner, event: NewEvent): Promise<OutboxRow> {
  // The text cast stores the object: a JSON string bound to a jsonb parameter would be stored as a jsonb string scalar.
  const [row] = await db.query<Record<string, unknown>>(
    `INSERT INTO realtime_events (channel, event, payload) VALUES ($1, $2, ($3::text)::jsonb) RETURNING ${COLUMNS}`,
    [event.channel, event.event, JSON.stringify(event.payload ?? {})],
  );
  if (!row) throw new Error("the outbox insert returned no row");
  return toRow(row);
}

/** Deletes events older than this many seconds (run from a cron). Returns how many. */
export async function trimOutbox(db: SqlRunner, olderThanSeconds: number): Promise<number> {
  const rows = await db.query<{ n: number }>(
    "WITH gone AS (DELETE FROM realtime_events WHERE created_at < now() - ($1::int * interval '1 second') RETURNING 1) SELECT count(*)::int AS n FROM gone",
    [olderThanSeconds],
  );
  return rows[0]?.n ?? 0;
}

/** A `exists` / `owns` / `open` function for `defineChannel` from one SQL text (`$1` = key, `$2` = person id). */
export const sqlCheck =
  (db: SqlRunner, text: string) =>
  async (...params: (string | number)[]): Promise<boolean> =>
    (await db.query(`${text} LIMIT 1`, params)).length > 0;

export function createPostgresOutbox(db: PostgresClient): Outbox {
  return {
    append: (event) => appendEvent(db, event),
    async readById(id) {
      const [row] = await db.query<Record<string, unknown>>(
        `SELECT ${COLUMNS} FROM realtime_events WHERE id = $1::bigint`,
        [id],
      );
      return row ? toRow(row) : null;
    },
    async readRecent(windowSeconds, after = "0") {
      const rows = await db.query<Record<string, unknown>>(
        `SELECT ${COLUMNS} FROM realtime_events WHERE created_at > now() - ($1::int * interval '1 second') AND id > $2::bigint ORDER BY id LIMIT 1000`,
        [windowSeconds, after],
      );
      return rows.map(toRow);
    },
    async position() {
      const [row] = await db.query<{
        latest: string;
        oldest: string | null;
        newest: string | null;
      }>(
        `SELECT coalesce(pg_sequence_last_value(pg_get_serial_sequence('realtime_events', 'id')::regclass), 0)::text AS latest,
                (SELECT min(id) FROM realtime_events)::text AS oldest,
                (SELECT max(id) FROM realtime_events)::text AS newest`,
      );
      return {
        latest: row?.latest ?? "0",
        oldest: row?.oldest ?? null,
        newest: row?.newest ?? null,
      };
    },
    async readChannelAfter(channel, after, limit) {
      const rows = await db.query<Record<string, unknown>>(
        `SELECT ${COLUMNS} FROM realtime_events WHERE channel = $1 AND id > $2::bigint ORDER BY id LIMIT $3::int`,
        [channel, after, limit],
      );
      return rows.map(toRow);
    },
    ...(db.listen
      ? {
          listen: async (onNotify: (id: string) => void) => {
            const subscription = await (db.listen as NonNullable<PostgresClient["listen"]>)(
              "realtime",
              onNotify,
            );
            return { unlisten: () => subscription.unlisten() };
          },
        }
      : {}),
    trim: (olderThanSeconds) => trimOutbox(db, olderThanSeconds),
  };
}

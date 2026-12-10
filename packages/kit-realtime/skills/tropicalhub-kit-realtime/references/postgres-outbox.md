# Postgres outbox reference

Import from `@tropicalhub/kit-realtime/postgres`.

## Migration (run once, idempotent)

`node_modules/@tropicalhub/kit-realtime/sql/realtime-outbox.sql` creates:

- table `realtime_events (id bigint identity, channel text, event text, payload jsonb, created_at timestamptz)` with indexes on `(channel, id)` and `created_at`;
- trigger `notify_realtime_event` that does `pg_notify('realtime', id)` after each insert (only the id travels: NOTIFY payloads are capped at 8000 bytes).

Run it from your migration tool or with `sql.unsafe(await Bun.file(path).text())`.

Grants: the hub role needs `SELECT` on `realtime_events` and `SELECT` on `realtime_events_id_seq` (the hub reads the sequence position; without it every subscribe answers `unavailable`). The writer role needs `INSERT`.

## Pieces

- `fromBunSql(sql)`: adapts a Bun `SQL` pool to `PostgresClient` (`query` and `listen`).
- `createPostgresOutbox(client)`: the `Outbox` for the hub. Without `listen` on the client the sweep alone delivers.
- `appendEvent(runner, { channel, event, payload })`: the writer. Pass a runner wrapping the transaction.
- `trimOutbox(runner, olderThanSeconds)`: returns how many rows were deleted. Run from a cron.
- `sqlCheck(runner, text)`: builds `exists` / `owns` / `open` functions from one SQL text.
- `SqlRunner`: `{ query<T>(text, params?): Promise<T[]> }`. Anything with that shape works (a transaction handle, a test double).

## Writing inside a transaction

```ts
import { SQL } from "bun";
import { appendEvent, type SqlRunner } from "@tropicalhub/kit-realtime/postgres";

declare const sql: SQL;
declare const token: string;

await sql.begin(async (tx) => {
  const runner: SqlRunner = {
    query: async (text, params) => (await tx.unsafe(text, params as never[])) as never,
  };
  await tx.unsafe("UPDATE orders SET status = 'shipped' WHERE token = $1", [token]);
  await appendEvent(runner, {
    channel: `order:${token}`,
    event: "order.shipped",
    payload: { carrier: "ACME" },
  });
});
```

If the transaction rolls back, no row exists and nothing is delivered. A pool-backed runner inside `begin` would commit the event on its own: never do that.

## Delivery and recovery

- Push path: NOTIFY carries the row id and the hub reads that row. Sweep path: every `sweepMs` (2 s) the hub re-reads rows from the last `sweepWindowSeconds` (30 s, capped at 1000 rows). A row is delivered once (`seen` ids are remembered for two minutes).
- Nothing is read while nobody is subscribed.
- A failed LISTEN is reported as `realtime_listen_failed`; delivery continues on the sweep.
- Multiple server instances each run their own hub on the same table. A client reconnecting to another instance resumes from its last id.
- Retention: a client that comes back after the retention window, or that missed more than `maxReplay` (200) events on a channel, receives `resync: true` and must re-read state over HTTP.

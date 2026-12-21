---
name: tropicalhub-kit-realtime
description: "Builds the server side of realtime (WebSocket) features with @tropicalhub/kit-realtime on Bun.serve: declared channels with authorization, typed channel formats, createRealtimeHub, transactional outbox on Postgres (appendEvent, trimOutbox, realtime_events table), resume after reconnect, session checks. Use when the user asks for live updates, push events, WebSocket channels, order tracking, notifications to a browser, a realtime hub, an outbox, or imports createRealtimeHub, defineChannel, defineChannelFormat, createChannelRegistry, createMemoryOutbox, createPostgresOutbox, appendEvent, runChannelAuthorizationMatrix. Covers setup, authorization kinds, Postgres migration, proxy and origin pitfalls, testing and a final checklist."
---

# @tropicalhub/kit-realtime (server)

## When to use

Use for any server-side realtime feature in a Bun service: pushing "something changed" events to browsers or phones. Do not hand-write a WebSocket handler, a `subscribe` protocol, replay logic or a pub/sub map: the package owns all of it. Screens use `@tropicalhub/kit-realtime-client` (skill `tropicalhub-kit-realtime-client`) or `@tropicalhub/kit-react` (skill `tropicalhub-kit-react`).

Full reference: `node_modules/@tropicalhub/kit-realtime/llms-full.txt` and `README.md`. Deep dives: `references/postgres-outbox.md`, `references/authorization.md`, `references/testing.md`, `references/protocol-and-limits.md`.

## Mental model

- A feature is a declaration: `defineChannelFormat` (name shape, typed events) plus `defineChannel` (who may listen). The hub is never edited to add a channel.
- The format file is shared with screens and must import only from `@tropicalhub/kit-realtime/protocol`, so a browser bundle never pulls server code.
- Whoever changes state writes the event into an outbox in the same transaction. The hub only reads the outbox and fans out through Bun's native pub/sub. Events carry little (enough to reconcile); screens re-read full state over HTTP.
- The outbox is a provider: `createPostgresOutbox` (production) or `createMemoryOutbox` (tests, dev). The same hub code runs on both. `runOutboxConformance` proves any implementation.
- Authorization is rechecked on every subscribe. Forbidden, missing and malformed all answer `forbidden`.
- When somebody loses or gains access, write `appendEvent(tx, accessChanged([personId]))` in the transaction of the change: their connections come back at once and every channel is authorized again. Without it, an open subscription goes on. To cut in this process after the commit, call `hub.disconnect({ userId })` (or `{ sessionId }`) or `await hub.revalidate({ userId })`; with several instances the call must reach every one.

## Setup (copy, then adapt)

Shared format, imported by server and screens:

```ts
import { defineChannelFormat } from "@tropicalhub/kit-realtime/protocol";

export const orderFormat = defineChannelFormat<{
  "order.shipped": { carrier: string };
  "order.paid": { number: string };
}>({
  kind: "order",
  prefix: "order:",
  key: "token", // token: 20 to 200 URL-safe characters
  events: ["order.shipped", "order.paid"],
});

export const cartFormat = defineChannelFormat<{ "cart.changed": { items: number } }>({
  kind: "cart",
  prefix: "cart:user:",
  key: "id", // id: positive integer, at most 10 digits
  events: ["cart.changed"],
});
```

Server (Postgres outbox; run the SQL migration first, see the checklist):

```ts
import {
  createChannelRegistry,
  createRealtimeHub,
  defineChannel,
  type ConnectionData,
  type Principal,
} from "@tropicalhub/kit-realtime";
import { createPostgresOutbox, fromBunSql, sqlCheck } from "@tropicalhub/kit-realtime/postgres";
import { SQL } from "bun";
import { cartFormat, orderFormat } from "./order-format";

const sql = new SQL(process.env.DATABASE_URL!);
const db = fromBunSql(sql);

const channels = createChannelRegistry([
  defineChannel(orderFormat, {
    by: "token",
    exists: sqlCheck(db, "SELECT 1 FROM orders WHERE token = $1"),
  }),
  defineChannel(cartFormat, { by: "same_user" }),
]);

async function authenticate(request: Request): Promise<Principal | null> {
  const [row] = await db.query<{ id: number; user_id: number; is_admin: boolean }>(
    "SELECT id, user_id, is_admin FROM sessions WHERE token = $1 AND expires_at > now()",
    [readSessionCookie(request)],
  );
  return row ? { userId: row.user_id, isAdmin: row.is_admin, sessionId: row.id } : null;
}
declare function readSessionCookie(request: Request): string; // your cookie parsing

const hub = createRealtimeHub({
  outbox: createPostgresOutbox(db),
  channels,
  allowedOrigins: ["https://app.example.com"], // exact origins (scheme, host, port)
  authenticate,
  // Batched: receives all live session ids (text), returns the ids still alive.
  checkSessions: async (sessionIds) => {
    const rows = await db.query<{ id: string }>(
      "UPDATE sessions SET last_seen_at = now() WHERE id = ANY($1::bigint[]) AND expires_at > now() RETURNING id::text AS id",
      [`{${sessionIds.join(",")}}`],
    );
    return new Set(rows.map((row) => row.id));
  },
  clientIp: (request) => request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null, // only behind a proxy you trust
  onError: (event, error) => console.error(JSON.stringify({ event, error: String(error) })),
});

const server = Bun.serve<ConnectionData>({
  port: 3000,
  fetch: async (request, bunServer) => {
    const response = await hub.upgrade(request, bunServer);
    if (response === null) return new Response("Not found", { status: 404 }); // your normal routes go here
    return response; // a Response (refused) or undefined (upgraded): return it untouched
  },
  websocket: hub.websocket,
});
await hub.start(server);

process.on("SIGTERM", async () => {
  await hub.stop(); // tells clients to reconnect elsewhere, stops timers and LISTEN
  server.stop();
  await sql.close();
});
```

Publishing, inside the transaction that changes the data (write this typed wrapper in your app; the package does not type `appendEvent`):

```ts
import { appendEvent, trimOutbox, type SqlRunner } from "@tropicalhub/kit-realtime/postgres";
import type { ChannelFormat, EventsOf, PayloadOf } from "@tropicalhub/kit-realtime/protocol";
import type { SQL } from "bun";
import { orderFormat } from "./order-format";

declare const sql: SQL; // the pool from the setup above
declare const db: SqlRunner; // fromBunSql(sql)
declare const token: string;

export function publish<Format extends ChannelFormat<any>, Name extends EventsOf<Format>>(
  runner: SqlRunner,
  format: Format,
  key: string | number,
  event: Name,
  payload: PayloadOf<Format, Name>,
) {
  return appendEvent(runner, { channel: format.name(key), event, payload });
}

await sql.begin(async (tx) => {
  // The runner MUST wrap the transaction handle, not the pool.
  const runner: SqlRunner = {
    query: async (text, params) => (await tx.unsafe(text, params as never[])) as never,
  };
  await tx.unsafe("UPDATE orders SET status = 'shipped' WHERE token = $1", [token]);
  await publish(runner, orderFormat, token, "order.shipped", { carrier: "ACME" });
});

// In a cron job (keeps the table small):
await trimOutbox(db, 6 * 3600);
```

Memory outbox (tests, local demo): `const outbox = createMemoryOutbox();` then `await outbox.append({ channel, event, payload })`.

## Patterns

1. New channel: add a format (shared) and a `defineChannel` entry. Never edit the hub.
2. Pick authorization by what the key is: `token` (secret in the name, thing must exist), `same_user` (key is the person id), `owner` / `owner_or_admin` (`owns(key, userId)`), `admin`, `public` (on purpose only). Details: `references/authorization.md`.
3. Pick the key shape by what the key is: `token`, `uuid`, `identifier` (`ABC-1234`), `id`, or your own `{ test, normalize? }`.
4. Write events only through a typed publisher inside the same transaction as the change. Rolled-back changes then emit nothing.
5. Authenticate from the handshake (cookie rides along; a browser WebSocket cannot set headers). Return `null` for anonymous visitors, who still reach `token` and `public` channels.
6. Use `checkSessions` for long-lived sockets and refresh "last seen" there, because an open socket makes no HTTP request.
7. Keep events small. Put the id or state version in the payload, never secrets or full records.
8. Run `hub.stop()` on shutdown so clients reconnect to another instance and resume.

## Pitfalls

- `hub.upgrade` returns `Response` (refused), `undefined` (upgraded) or `null` (not your path). Compare only with `=== null`. Never write `?? new Response(...)`: it replaces `undefined` and breaks the upgrade.
- Without `await hub.start(server)` nothing is delivered: no LISTEN, no sweep, no heartbeat, no session checks.
- `allowedOrigins` is required. An empty array refuses every browser (an Origin header is always sent) and only lets clients without an Origin through. The check runs only when an Origin header exists, so it is a browser-CSRF defense, not authentication.
- Per-IP cap: `maxConnectionsPerIp` is 20 and counted on the socket address. Behind a proxy or load balancer every user shares one address and users get 429. Pass `clientIp` that reads the trusted proxy header.
- The outbox needs a migration: run `node_modules/@tropicalhub/kit-realtime/sql/realtime-outbox.sql` once (idempotent). It creates `realtime_events` and the NOTIFY trigger. Without the table every subscribe fails with `unavailable`.
- The hub role needs `SELECT` on `realtime_events` and on its sequence `realtime_events_id_seq`; without the sequence grant `position()` throws "permission denied" and every subscribe answers `unavailable`. The writer role needs `INSERT`.
- `appendEvent(fromBunSql(sql), ...)` inside `sql.begin` writes outside the transaction. Wrap `tx.unsafe` as shown.
- `appendEvent` does not check the event name or payload against the format. Wrap it in a typed publisher. An event name not listed in `events` is still delivered, and screens silently ignore names they do not handle.
- Payloads over `maxPayloadBytes` (8 KB) go out as `{}` without error. Send ids and let the screen refetch.
- `sqlCheck(db, text)` appends ` LIMIT 1`: no trailing `;`, no own `LIMIT`. Parameters are `$1` = key (always text, so cast: `$1::int`), `$2` = person id for `owns` and `open`. A `$2` the SQL never uses fails in Postgres.
- `format.name(key)` does not validate the key. A bad key (a token under 20 characters, an `id` over 10 digits or with a leading zero) is only refused at subscribe, as `forbidden`. Generate tokens with at least 20 URL-safe characters. `kind` is 2 to 41 lowercase letters, digits or hyphens.
- Two formats may not share the same prefix and suffix, and a kind is unique. `createChannelRegistry` throws at startup.
- `owner` with `open`: when `open(key)` is true anyone, even anonymous, may listen. Use it only for things that have no owner yet.
- `same_user` compares `String(userId)` with the key. Use an `id` shape key. An administrator is not let in; declare `owner_or_admin` if admins need it.
- `sweepWindowSeconds` (30) must be longer than your longest transaction, or a late commit can be missed when its NOTIFY is lost. If LISTEN cannot start (for example a pooler that does not support it), `realtime_listen_failed` goes to `onError` and delivery falls back to the sweep (2 s default): latency, not loss.
- `trimOutbox` too aggressively makes every returning client `resync`. Keep several hours, longer than typical offline time. Trimmed or too-many-missed (over 200) events cause `resync: true`, never a gap.
- Limits: 16 subscriptions per connection (`maxSubscriptionsPerConnection`), 1024-byte client frames, 40-frame burst at 4 per second, 10,000 connections, 512 KB backpressure (slow clients are closed with 1013 and resume). Raise them through `limits` only with a reason.
- Sessions: a `Principal` without `sessionId` is never rechecked. `checkSessions` receives ids as strings; return the ids as strings, even when the database ids are numbers.
- A throw in `authenticate` answers 503, never anonymous. Return `null` for "no valid session".
- Deleted access takes effect at the next subscribe or the next `checkSessions` round; already-subscribed sockets are not unsubscribed by a permission change alone. Write `accessChanged`, or call `hub.disconnect` / `hub.revalidate` after the commit, to cut them now. Those two act on one instance only. `revalidate` keeps the administrator flag the connection opened with unless you pass `{ isAdmin }`.
- The socket path is `/realtime` unless `path` is set; the client must use the same path.

## Testing

Use the package's own helpers from `@tropicalhub/kit-realtime/testing` (bun:test): `runChannelAuthorizationMatrix(registry, fixtures)` needs one fixture per declared kind and `missingKey` for `token` channels; `runOutboxConformance(name, make)` for every outbox in use. For a delivery test run the hub on `Bun.serve` with port 0 and a memory outbox, subscribe with a plain `WebSocket`, then `await outbox.append(...)` and `await hub.idle()`. See `references/testing.md` for runnable code.

## Before saying you are done

1. The SQL migration ran on the target database and the roles have the grants.
2. Every channel has a fixture in `runChannelAuthorizationMatrix` and the suite passes; `runOutboxConformance` ran for the outbox in use.
3. Format files import only from `@tropicalhub/kit-realtime/protocol`.
4. Events are written in the same transaction as the change, through a typed publisher.
5. `allowedOrigins` lists the real page origins; `clientIp` is set when a proxy sits in front.
6. `hub.start(server)` is called and `hub.stop()` runs on shutdown.
7. `authenticate` returns `null` (not a throw) for anonymous; `checkSessions` returns string ids.
8. The typecheck, lint and tests of the project pass with no warnings.

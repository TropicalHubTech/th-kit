<div align="center">

# 📡 @tropicalhub/kit-realtime

**Declare a channel. Get a secure, resumable realtime hub for `Bun.serve`.**

[![npm version](https://img.shields.io/npm/v/@tropicalhub/kit-realtime?color=cb3837&logo=npm)](https://www.npmjs.com/package/@tropicalhub/kit-realtime)
[![license: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](https://opensource.org/licenses/MIT)
[![runtime: Bun](https://img.shields.io/badge/runtime-Bun-f9f1e1?logo=bun&logoColor=black)](https://bun.sh)
[![types: TypeScript](https://img.shields.io/badge/types-TypeScript-3178c6?logo=typescript&logoColor=white)](https://www.typescriptlang.org)

</div>

---

## ✨ Why

- 🧩 **Channels are declarations.** Name format, typed events and authorization live in one `defineChannel` call. The hub is never edited.
- 🔐 **Authorization is explicit and rechecked on every subscribe.** Forbidden, missing and malformed all answer the same `forbidden`, so nobody can probe ids through the socket.
- 📮 **Transactional outbox.** Write the event in the same transaction as your change. It exists exactly when that change committed, even if no process was up at that instant.
- 🔁 **Resume without holes.** Clients send the last event id they saw. The hub replays what they missed, or says `resync` when history cannot be trusted.
- ⚡ **Built for fan-out.** Each event is serialized once and delivered through Bun's native pub/sub. The JavaScript cost per event does not grow with the number of sockets, and no socket triggers a database query.
- 🛡️ **Safe defaults.** Origin allow-list, connection caps, message rate limits, payload cap and slow-consumer backpressure.

## ⚡ Performance

One publish instead of a loop: <!-- bench:results[mode=hub,sockets=2000,events=500].deliveriesPerSecond /1000000 -->1.64 million deliveries per second to 2,000 real WebSockets, against <!-- bench:results[mode=naive,sockets=2000,events=500].deliveriesPerSecond -->125,912 for a per-socket loop on the same server.

| What                                          | Measured                                                                                                                                                                                  |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Deliveries per second, burst to 2,000 sockets | <!-- bench:results[mode=hub,sockets=2000,events=500].deliveriesPerSecond -->1,641,944 (loop: <!-- bench:results[mode=naive,sockets=2000,events=500].deliveriesPerSecond -->125,912)       |
| Server CPU per event                          | <!-- bench:results[mode=hub,sockets=2000,events=500].ingestMicrosPerEvent -->24.9 µs (loop: <!-- bench:results[mode=naive,sockets=2000,events=500].ingestMicrosPerEvent /1000 -->15.9 ms) |
| Memory per socket                             | <!-- bench:results[mode=hub,sockets=2000,events=500].bytesPerSocket /1000 -->7.0 KB (loop: <!-- bench:results[mode=naive,sockets=2000,events=500].bytesPerSocket /1000 -->4.6 KB)         |
| Size, server / browser protocol (gzip)        | <!-- bench:size.sizes.kit-realtime.gzipBytes /1000 -->6.0 KB / <!-- bench:size.sizes.kit-realtime/protocol.gzipBytes /1000 -->1.3 KB                                                      |

The hub uses more memory per socket than the loop. Latency in this test is set by the load generators on the same machine, so it is not used as a selling point.

AMD Ryzen 5 4500 (12 threads), 32 GB, Bun 1.4.5, Linux; median of 3 runs on a machine checked for foreign load. Reproduce with `bun run bench` in the repository. Method and limitations: [docs/performance.md](https://github.com/TropicalHubTech/th-kit/blob/main/docs/performance.md).

## 📦 Install

```bash
bun add @tropicalhub/kit-realtime
# npm install @tropicalhub/kit-realtime
# pnpm add @tropicalhub/kit-realtime
```

> The hub targets `Bun.serve`. The `/protocol` entry point is plain TypeScript and safe to import from a browser bundle.

## 🚀 Quick start

A complete hub with an in-memory outbox: declare a channel, boot the server, publish an event.

```ts
import {
  createChannelRegistry,
  createMemoryOutbox,
  createRealtimeHub,
  defineChannel,
} from "@tropicalhub/kit-realtime";
import { defineChannelFormat } from "@tropicalhub/kit-realtime/protocol";

// 1. Declare the channel once. Share this file with your screens.
export const orderFormat = defineChannelFormat<{ "order.shipped": { carrier: string } }>({
  kind: "order",
  prefix: "order:",
  key: "token",
  events: ["order.shipped"],
});

// 2. Declare who may listen.
const channels = createChannelRegistry([
  defineChannel(orderFormat, {
    by: "token",
    exists: (token) => token === "tok_0123456789abcdefghij",
  }),
]);

// 3. Boot the hub.
const outbox = createMemoryOutbox();
const hub = createRealtimeHub({
  outbox,
  channels,
  allowedOrigins: ["https://app.example.com"],
});

const server = Bun.serve({
  port: 3000,
  fetch: async (request, bunServer) => {
    const response = await hub.upgrade(request, bunServer);
    return response === null ? new Response("Not found", { status: 404 }) : response;
  },
  websocket: hub.websocket,
});
await hub.start(server);

// 4. Say something.
await outbox.append({
  channel: orderFormat.name("tok_0123456789abcdefghij"),
  event: "order.shipped",
  payload: { carrier: "ACME Express" },
});
```

`hub.upgrade` returns a `Response` to refuse the handshake, `undefined` once it upgraded the socket, and `null` when the request is not for the realtime path (it is yours to handle).

## 🧭 Core concepts

### 🏷️ Channel formats

A format is the shape of one kind of channel, shared by the server and the screens. The type argument maps event names to payloads.

```ts
import { defineChannelFormat } from "@tropicalhub/kit-realtime/protocol";

const cartFormat = defineChannelFormat<{ "cart.changed": { items: number } }>({
  kind: "cart",
  prefix: "cart:user:",
  key: "id",
  events: ["cart.changed"],
});

cartFormat.name(7); // "cart:user:7"
cartFormat.parse("cart:user:7"); // "7"
cartFormat.parse("cart:user:abc"); // null (malformed key)
```

| Key shape    | Matches                                                    | Typical use                       |
| ------------ | ---------------------------------------------------------- | --------------------------------- |
| `token`      | 20 to 200 URL-safe characters, an unguessable secret       | public order tracking links       |
| `uuid`       | A UUID (normalized to lower case)                          | resources with opaque ids         |
| `identifier` | 1 to 64 letters, digits, dash or underscore (case is kept) | public references like `ABC-1234` |
| `id`         | A positive integer of up to ten digits                     | numeric database ids              |

You can also pass your own `{ test, normalize? }` object as `key`.

### 🔐 Authorization

Every channel declares how a subscription is authorized. Nothing is implicit and nothing is remembered from an earlier subscribe. If access is revoked, a re-subscription drops the previous one. To cut it at once, write `accessChanged([personId])` to the outbox in the transaction of the change: the connections of that person come back immediately and every channel is authorized again.

To cut it from the process that made the change, without waiting for the outbox, call the hub **after the commit** that took the access away:

```ts
hub.disconnect({ userId: person.id }); // person disabled, or signed out everywhere
hub.disconnect({ sessionId: session.id }); // one session ended
await hub.revalidate({ userId: person.id }); // lost a project, or a role: ask `canSubscribe` again
await hub.revalidate({ userId: person.id }, { isAdmin: false }); // ... and the administrator flag changed too
```

- `disconnect` closes the sockets of the person or session on the spot with `SessionEnded` (4401) and returns how many it closed. They hear nothing from then on, and `kit-realtime-client` reconnects through `authenticate`, so a person who can no longer sign in comes back anonymous. A handshake that was being authenticated when you called it is closed as it opens.
- `revalidate` runs `canSubscribe` again for every live subscription of the person or session. The ones no longer allowed are dropped and answered `forbidden` (`onForbidden` in the client); the ones still allowed are left as they were, with no new subscription and no event missed. It resolves with how many it dropped, and none of them hears anything after that. A check that throws drops that subscription and answers `unavailable`, so the client asks again. A connection keeps the administrator flag it opened with: pass `{ isAdmin }` when the change was that flag.
- Both match exactly one of `userId` or `sessionId` (`ConnectionMatch`); anything else throws.
- Both act on this instance only. With several instances, the call has to reach every one of them; `accessChanged` does, through the outbox.

| `by`             | Who may listen                                                             | You provide                       |
| ---------------- | -------------------------------------------------------------------------- | --------------------------------- |
| `token`          | Anyone holding the secret key, as long as the thing exists                 | `exists(key)`                     |
| `same_user`      | The signed-in person whose id is the key                                   | nothing                           |
| `owner`          | The signed-in person who owns the thing; `open` names things with no owner | `owns(key, userId)`, `open?(key)` |
| `owner_or_admin` | The owner, or an administrator                                             | `owns(key, userId)`               |
| `admin`          | Administrators only                                                        | nothing                           |
| `public`         | Anyone (declare it on purpose)                                             | nothing                           |

```ts
const accountChannels = createChannelRegistry([defineChannel(cartFormat, { by: "same_user" })]);
```

### 📮 The outbox and Postgres

Whoever changes state writes the event in the **same transaction**. The hub only reads.

```ts
import {
  appendEvent,
  createPostgresOutbox,
  fromBunSql,
  sqlCheck,
  trimOutbox,
} from "@tropicalhub/kit-realtime/postgres";
import { SQL } from "bun";

const sql = new SQL(process.env.DATABASE_URL!);
const db = fromBunSql(sql);

// Channel that checks the database: $1 is the key, $2 the person id.
const orderChannels = createChannelRegistry([
  defineChannel(orderFormat, {
    by: "token",
    exists: sqlCheck(db, "SELECT 1 FROM orders WHERE token = $1"),
  }),
]);

// The hub reads from Postgres and is woken up by LISTEN/NOTIFY.
const pgHub = createRealtimeHub({
  outbox: createPostgresOutbox(db),
  channels: orderChannels,
  allowedOrigins: ["https://app.example.com"],
});

// In your service, inside the transaction that changes the order:
//   await appendEvent(tx, { channel: orderFormat.name(token), event: "order.shipped", payload: { carrier } });

// In a cron job: keep the table small.
await trimOutbox(db, 3600);
```

Create the table once with the idempotent script shipped in the package: `node_modules/@tropicalhub/kit-realtime/sql/realtime-outbox.sql`. It also installs the trigger that sends `NOTIFY` with the row id (the row itself is read by id, so a late commit is never skipped).

### 🙋 Who is connecting?

Resolve the caller from the handshake (cookie, token). Return `null` for anonymous visitors, who can still use `token` and `public` channels.

```ts
const authedHub = createRealtimeHub({
  outbox,
  channels,
  allowedOrigins: ["https://app.example.com"],
  authenticate: async (request) => {
    const session = await lookupSession(request.headers.get("cookie"));
    return session
      ? { userId: session.userId, isAdmin: session.isAdmin, sessionId: session.id }
      : null;
  },
  // One batched call for every signed-in socket (default every 60 s).
  // Return the ids that are still alive; the others are closed with code 4401.
  checkSessions: async (sessionIds) => new Set(await findAliveSessions(sessionIds)),
});
```

> 💡 `checkSessions` is the right place to refresh "last seen" for the listed sessions (one `UPDATE ... WHERE id = ANY($1)`). A socket open for hours makes no HTTP request, so without it the session would look idle.

### 🔁 Resume

The client sends `after` with the last event id it saw on that channel. The hub then:

1. replays the rows it missed and continues live, with no gap and no reordering; or
2. answers `resync: true` when the history cannot be trusted (first subscription, trimmed rows, too many rows or bytes). The screen then reads the full state over HTTP.

Rows that commit after others with a higher id are kept for two minutes and sent on resume too. One case is left: with more than one instance, one whose notifications are late may read two such rows already in the order of their ids, and somebody who resumes there with the higher one misses the other. Put what cannot be missed in the state that the screen reads over HTTP.

Events carry little: what a screen needs to reconcile, never sensitive data. Payloads above `maxPayloadBytes` (8 KB by default) go out empty.

<details>
<summary>⚙️ <strong>Hub options and limits</strong></summary>

| Option                                                                     | Meaning                                                                                                                                                                                   |
| -------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `outbox`                                                                   | Where events are read from (`createMemoryOutbox`, `createPostgresOutbox`)                                                                                                                 |
| `channels`                                                                 | The registry from `createChannelRegistry`                                                                                                                                                 |
| `allowedOrigins`                                                           | **Required.** Handshakes from other origins get `403`                                                                                                                                     |
| `authenticate`                                                             | Resolves the caller from the handshake; throwing answers `503`                                                                                                                            |
| `checkSessions`                                                            | Batched session liveness check; dead sessions are closed with `SessionEnded` (4401)                                                                                                       |
| `clientIp`                                                                 | Where to read the client address (for example a proxy header)                                                                                                                             |
| `path`                                                                     | Socket path, default `/realtime`                                                                                                                                                          |
| `limits`                                                                   | Partial override of `DEFAULT_HUB_LIMITS`                                                                                                                                                  |
| `sweepMs`, `tickMs`, `heartbeatMs`, `sessionCheckMs`, `sweepWindowSeconds` | Timers (the sweep is the safety net behind the push path). Keep `sweepWindowSeconds` above the longest transaction that writes events: one that takes longer may be missed by who is away |
| `readTimeoutMs`                                                            | How long the outbox may take to answer one read (default 5 s); a handshake that waits for a longer one gets a 503                                                                         |
| `onError`                                                                  | Structured error sink, for example `realtime_relay_failed`                                                                                                                                |

Default limits (`DEFAULT_HUB_LIMITS`):

| Limit                 | Default    |
| --------------------- | ---------- |
| `maxConnections`      | 10,000     |
| `maxConnectionsPerIp` | 20         |
| `messageBurst`        | 40 frames  |
| `messagesPerSecond`   | 4          |
| `ringSize`            | 256 events |
| `maxPayloadBytes`     | 8 KB       |
| `backpressureBytes`   | 512 KB     |
| `maxReplay`           | 200 events |

The hub also exposes `start(server)`, `stop()` (tells every client to go, they reconnect elsewhere), `disconnect(match)` and `revalidate(match)` (see Authorization), `stats()` and `ingest(row)`.

</details>

<details>
<summary>📜 <strong>Wire protocol</strong></summary>

JSON text frames only.

- **Client to server:** `subscribe` (with optional `after`), `unsubscribe`, `ping`.
- **Server to client:** `hello`, `subscribed` (with `cursor` and `resync`), `unsubscribed`, `event`, `error`, `heartbeat`, `pong`.
- **Error codes:** `forbidden`, `invalid_message`, `rate_limited`, `too_many_subscriptions`, `unavailable`.
- **Close codes:** `1001` going away, `1008` policy violation, `1013` try again later (slow consumer), `4401` session ended (also what `hub.disconnect` sends), `4403` access changed (reconnect at once).
- Up to 16 subscriptions per connection by default (`limits.maxSubscriptionsPerConnection`); client frames are capped at 1024 bytes.

`parseClientMessage`, `parseServerMessage`, `compareEventIds` and `isEventId` are exported from `@tropicalhub/kit-realtime/protocol` for custom clients. Event ids are decimal strings (they are bigints), so compare them with `compareEventIds`.

</details>

## 🤝 Pairs well with

| Package                                                                                              | What it adds                                                                             |
| ---------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| [`@tropicalhub/kit-realtime-client`](https://www.npmjs.com/package/@tropicalhub/kit-realtime-client) | The browser and Bun client: one socket, reconnect with backoff, resume, polling fallback |
| [`@tropicalhub/kit-react`](https://www.npmjs.com/package/@tropicalhub/kit-react)                     | React hooks over that client                                                             |
| [`@tropicalhub/kit-queue`](https://www.npmjs.com/package/@tropicalhub/kit-queue)                     | Postgres job queue: a worker can `appendEvent` when a job finishes                       |

## 🧪 Testing

`@tropicalhub/kit-realtime/testing` ships two conformance suites for `bun:test`.

```ts
import {
  createChannelRegistry,
  createMemoryOutbox,
  defineChannel,
} from "@tropicalhub/kit-realtime";
import {
  runChannelAuthorizationMatrix,
  runOutboxConformance,
} from "@tropicalhub/kit-realtime/testing";

// Generates the matrix (owner, other person, anonymous, admin, missing thing) from what each channel declares.
// It fails when a declared kind has no fixture, so a channel never goes untested.
runChannelAuthorizationMatrix(channels, [
  {
    kind: "order",
    existingKey: "tok_0123456789abcdefghij",
    missingKey: "tok_zzzzzzzzzzzzzzzzzzzz",
  },
]);

// Run the outbox contract on every implementation you use.
runOutboxConformance("memory", async () => createMemoryOutbox());
```

For tests without a network, `createMemoryOutbox()` is a complete in-memory outbox.

## 🤖 For AI agents

This package ships an agent skill, `tropicalhub-kit-realtime`, with the correct setup, the patterns and the pitfalls of the server side: channels, authorization, hub, outbox and the Postgres migration. Install it into your project so Claude Code, Cursor, Codex and other agents use the library correctly:

```bash
bunx @tropicalhub/skills install
```

The command finds the skills that ship inside every installed `@tropicalhub/*` package and copies them into `.claude/skills` and `.agents/skills`. Run it again after upgrading the packages to keep the skills in sync. The package also ships `llms.txt`, `llms-full.txt` and `AGENTS.md` (the full reference, generated from the code) next to this README.

## 📄 License

MIT © Tropical Hub

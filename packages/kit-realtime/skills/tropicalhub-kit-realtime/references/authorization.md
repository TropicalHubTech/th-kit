# Channel authorization reference

Every `defineChannel(format, authorize)` must declare how a subscription is allowed. `defineChannel` throws at startup when a required function is missing. Authorization runs on every subscribe and is never remembered.

| `by`             | Allowed                                                                                    | You provide             | Typical key shape          |
| ---------------- | ------------------------------------------------------------------------------------------ | ----------------------- | -------------------------- |
| `token`          | Anyone holding the key, if `exists(key)` is true                                           | `exists(key)`           | `token`                    |
| `same_user`      | The signed-in person whose id equals the key (compared as text)                            | nothing                 | `id`                       |
| `owner`          | The signed-in person for whom `owns(key, userId)` is true; `open(key)` true lets anyone in | `owns`, optional `open` | `id`, `uuid`, `identifier` |
| `owner_or_admin` | Like `owner`, plus `Principal.isAdmin`                                                     | `owns`                  | `id`, `uuid`               |
| `admin`          | `isAdmin` only                                                                             | nothing                 | `id`                       |
| `public`         | Anyone                                                                                     | nothing                 | any                        |

Rules that follow from the code:

- Anonymous visitors (`authenticate` returned `null`, or no `authenticate`) have `userId: null`. They pass only `token`, `public`, and `owner` channels whose `open(key)` is true.
- `token` security is the secrecy of the key plus `exists`. Generate keys with a CSPRNG, at least 20 characters. A `token` channel without a real existence check is refused at declaration time.
- `owns` receives the person id exactly as `authenticate` returned it (number or string). Compare with care (`String(userId)`).
- `sqlCheck(db, "SELECT 1 FROM invoices WHERE id = $1::int AND owner_id = $2")` builds `owns`. It appends ` LIMIT 1` and passes `[key, userId]`; for `exists` and `open` only `[key]` is passed. Every placeholder must be used.
- The caller cannot tell "forbidden" from "does not exist" from "malformed": all are `forbidden`.
- A re-subscribe that is no longer allowed drops the previous subscription of that socket.

Example: invoices owned by a person, visible to admins:

```ts
import { defineChannel } from "@tropicalhub/kit-realtime";
import { sqlCheck, type SqlRunner } from "@tropicalhub/kit-realtime/postgres";
import { defineChannelFormat } from "@tropicalhub/kit-realtime/protocol";

declare const db: SqlRunner;

export const invoiceFormat = defineChannelFormat<{ "invoice.paid": { id: number } }>({
  kind: "invoice",
  prefix: "invoice:",
  key: "id",
  events: ["invoice.paid"],
});

export const invoiceChannel = defineChannel(invoiceFormat, {
  by: "owner_or_admin",
  owns: sqlCheck(db, "SELECT 1 FROM invoices WHERE id = $1::int AND owner_id = $2::int"),
});
```

## Testing authorization

`runChannelAuthorizationMatrix(registry, fixtures)` from `@tropicalhub/kit-realtime/testing` runs the matrix for every declared kind and fails when a kind has no fixture. What each `by` needs in its fixture:

| `by`                      | Required fixture fields                                      | Optional             |
| ------------------------- | ------------------------------------------------------------ | -------------------- |
| `same_user`               | `ownerId` (it is both the person and the key: `cart:user:7`) | `otherUserId`        |
| `token`                   | `existingKey`, `missingKey`                                  |                      |
| `owner`, `owner_or_admin` | `existingKey`, `ownerId`, `otherUserId`                      | `missingKey` (owner) |
| `admin`                   | nothing (the key defaults to `"1"`)                          | `existingKey`        |
| `public`                  | nothing                                                      | `existingKey`        |

For `same_user`, `existingKey` is ignored: only `ownerId` is read. A fixture with just `existingKey` makes the matrix fail (the "owner" becomes anonymous), which looks like a bug in the channel when the fixture is incomplete. `otherUserId` is optional; the default is `"other-user"`.

```ts
import { createChannelRegistry, defineChannel } from "@tropicalhub/kit-realtime";
import { defineChannelFormat } from "@tropicalhub/kit-realtime/protocol";
import { runChannelAuthorizationMatrix } from "@tropicalhub/kit-realtime/testing";

const cartFormat = defineChannelFormat<{ "cart.changed": { items: number } }>({
  kind: "cart",
  prefix: "cart:user:",
  key: "id",
  events: ["cart.changed"],
});
const channels = createChannelRegistry([defineChannel(cartFormat, { by: "same_user" })]);

// same_user: ownerId is the person AND the key (`cart:user:7`); existingKey is ignored.
runChannelAuthorizationMatrix(channels, [{ kind: "cart", ownerId: 7 }]);
```

The matrix calls the registry directly; it does not prove the hub wires it. For the real path (authenticated socket, `forbidden` frame, replay with `after`) use a real hub with the memory outbox. In the test, `authenticate` reads the user id from the query string of the socket URL (production reads the session cookie). The socket sends `subscribe` and the test reads the frames: `error` with `code: "forbidden"` for another person's channel; `subscribed` with `resync: false` followed by only the missed `event` frames when `after` is a known id; `resync: true` when `after` is missing.

```ts
import { afterAll, expect, test } from "bun:test";
import {
  createChannelRegistry,
  createMemoryOutbox,
  createRealtimeHub,
  defineChannel,
  type ConnectionData,
} from "@tropicalhub/kit-realtime";
import { defineChannelFormat } from "@tropicalhub/kit-realtime/protocol";

const cartFormat = defineChannelFormat<{ "cart.changed": { items: number } }>({
  kind: "cart",
  prefix: "cart:user:",
  key: "id",
  events: ["cart.changed"],
});
const outbox = createMemoryOutbox();
const hub = createRealtimeHub({
  outbox,
  channels: createChannelRegistry([defineChannel(cartFormat, { by: "same_user" })]),
  allowedOrigins: [], // test sockets send no Origin header
  // Test sign-in: the query string carries the user id. Production reads the session cookie.
  authenticate: (request) => {
    const userId = new URL(request.url).searchParams.get("as");
    return userId === null ? null : { userId: Number(userId), isAdmin: false, sessionId: 1 };
  },
});
const server = Bun.serve<ConnectionData>({
  port: 0,
  hostname: "127.0.0.1",
  fetch: async (request, bunServer) => {
    const response = await hub.upgrade(request, bunServer);
    return response === null ? new Response("Not found", { status: 404 }) : response;
  },
  websocket: hub.websocket,
});
await hub.start(server);
afterAll(async () => {
  await hub.stop();
  server.stop(true);
});

type Frame = Record<string, unknown>;

// Opens a socket as `userId`, sends the first frame, and resolves with every frame until `until` matches.
async function connect(userId: number) {
  const frames: Frame[] = [];
  const socket = new WebSocket(`ws://127.0.0.1:${server.port}/realtime?as=${userId}`);
  socket.onmessage = (event) => frames.push(JSON.parse(String(event.data)) as Frame);
  await new Promise((resolve) => (socket.onopen = resolve));
  async function waitFor(done: () => boolean) {
    for (let attempt = 0; attempt < 100 && !done(); attempt++) await Bun.sleep(10);
  }
  return { frames, socket, waitFor };
}

test("a person cannot listen to another person's channel", async () => {
  const intruder = await connect(8);
  intruder.socket.send(JSON.stringify({ type: "subscribe", channel: cartFormat.name("7") }));
  await intruder.waitFor(() => intruder.frames.some((frame) => frame.type === "error"));
  expect(intruder.frames.find((frame) => frame.type === "error")).toMatchObject({
    code: "forbidden",
    channel: "cart:user:7",
  });
  expect(intruder.frames.some((frame) => frame.type === "subscribed")).toBe(false);
  intruder.socket.close();
});

test("after replays only what the client missed, oldest first", async () => {
  const channel = cartFormat.name("7");
  const first = await outbox.append({ channel, event: "cart.changed", payload: { items: 1 } });
  await outbox.append({ channel, event: "cart.changed", payload: { items: 2 } });
  await outbox.append({ channel, event: "cart.changed", payload: { items: 3 } });

  const owner = await connect(7);
  owner.socket.send(JSON.stringify({ type: "subscribe", channel, after: first.id }));
  await owner.waitFor(() => owner.frames.filter((frame) => frame.type === "event").length >= 2);
  const events = owner.frames.filter((frame) => frame.type === "event");
  expect(events.map((frame) => frame.payload)).toEqual([{ items: 2 }, { items: 3 }]);
  expect(owner.frames.find((frame) => frame.type === "subscribed")).toMatchObject({
    resync: false,
  });
  owner.socket.close();

  const fresh = await connect(7); // no `after`: first subscription, the client must refetch
  fresh.socket.send(JSON.stringify({ type: "subscribe", channel }));
  await fresh.waitFor(() => fresh.frames.some((frame) => frame.type === "subscribed"));
  expect(fresh.frames.find((frame) => frame.type === "subscribed")).toMatchObject({ resync: true });
  fresh.socket.close();
});
```

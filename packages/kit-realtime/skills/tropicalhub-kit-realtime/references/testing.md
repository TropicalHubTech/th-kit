# Testing reference (bun:test)

Everything is exported from `@tropicalhub/kit-realtime/testing` and `createMemoryOutbox`. No database needed.

## Authorization matrix and outbox contract

```ts
import {
  createChannelRegistry,
  createMemoryOutbox,
  defineChannel,
} from "@tropicalhub/kit-realtime";
import { defineChannelFormat } from "@tropicalhub/kit-realtime/protocol";
import {
  runChannelAuthorizationMatrix,
  runOutboxConformance,
} from "@tropicalhub/kit-realtime/testing";

const ORDER_KEY = "tok_0123456789abcdefghij";
const orderFormat = defineChannelFormat<{ "order.shipped": { carrier: string } }>({
  kind: "order",
  prefix: "order:",
  key: "token",
  events: ["order.shipped"],
});
const invoiceFormat = defineChannelFormat<{ "invoice.paid": { id: number } }>({
  kind: "invoice",
  prefix: "invoice:",
  key: "id",
  events: ["invoice.paid"],
});

const channels = createChannelRegistry([
  defineChannel(orderFormat, { by: "token", exists: (key) => key === ORDER_KEY }),
  defineChannel(invoiceFormat, {
    by: "owner_or_admin",
    owns: (key, userId) => key === "10" && String(userId) === "7",
  }),
]);

runChannelAuthorizationMatrix(channels, [
  { kind: "order", existingKey: ORDER_KEY, missingKey: "tok_zzzzzzzzzzzzzzzzzzzz" },
  { kind: "invoice", existingKey: "10", ownerId: 7, otherUserId: 8, missingKey: "11" },
]);
runOutboxConformance("memory", async () => createMemoryOutbox());
```

Fixture fields: `kind` (required for every declared kind, or the suite fails), `existingKey`, `ownerId`, `otherUserId`, `missingKey` (required for `token` channels). For `same_user` give `ownerId` only (`existingKey` is ignored; the table in `authorization.md` lists every `by`). Forbidden-per-person and replay-with-`after` tests through a real hub are in `authorization.md`. For `admin` the key defaults to `"1"`. For a Postgres outbox pass a factory that migrates and truncates, and the third argument `skip` when no database URL is set: `runOutboxConformance("postgres", fresh, !process.env.TEST_DATABASE_URL)`.

## Delivery through a real hub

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

const ORDER_KEY = "tok_0123456789abcdefghij";
const orderFormat = defineChannelFormat<{ "order.shipped": { carrier: string } }>({
  kind: "order",
  prefix: "order:",
  key: "token",
  events: ["order.shipped"],
});
const outbox = createMemoryOutbox();
const hub = createRealtimeHub({
  outbox,
  channels: createChannelRegistry([
    defineChannel(orderFormat, { by: "token", exists: (key) => key === ORDER_KEY }),
  ]),
  allowedOrigins: [], // test sockets send no Origin header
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

test("an event written to the outbox reaches a subscribed socket", async () => {
  const frames: Array<Record<string, unknown>> = [];
  const socket = new WebSocket(`ws://127.0.0.1:${server.port}/realtime`);
  socket.onmessage = (event) => frames.push(JSON.parse(String(event.data)));
  await new Promise((resolve) => (socket.onopen = resolve));
  socket.send(JSON.stringify({ type: "subscribe", channel: orderFormat.name(ORDER_KEY) }));
  for (
    let attempt = 0;
    attempt < 100 && !frames.some((frame) => frame.type === "subscribed");
    attempt++
  )
    await Bun.sleep(10);
  await outbox.append({
    channel: orderFormat.name(ORDER_KEY),
    event: "order.shipped",
    payload: { carrier: "ACME" },
  });
  await hub.idle();
  for (let attempt = 0; attempt < 100 && !frames.some((frame) => frame.type === "event"); attempt++)
    await Bun.sleep(10);
  expect(frames.find((frame) => frame.type === "event")).toMatchObject({
    event: "order.shipped",
    payload: { carrier: "ACME" },
  });
  socket.close();
});
```

Notes: wait for the `subscribed` frame before appending (events for a channel nobody listens to are not buffered for live delivery; resume covers late subscribers only through `after`). Poll for frames instead of fixed sleeps. Use `hub.stats()` to assert connections and channels, `hub.ingest(row)` to inject a row without an outbox, and `now` (hub option) plus the timers (`sweepMs`, `tickMs`, `sessionCheckMs`) to drive session checks quickly in tests.

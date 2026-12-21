import { afterEach, describe, expect, test } from "bun:test";
import { createChannelRegistry, defineChannel, type ParsedChannel } from "./channels.ts";
import { createRealtimeHub, type ConnectionData, type HubOptions } from "./hub.ts";
import { accessChanged, createMemoryOutbox, type OutboxRow } from "./outbox.ts";
import { defineChannelFormat, type ServerMessage } from "./protocol.ts";
import { runChannelAuthorizationMatrix, runOutboxConformance } from "./testing.ts";

const TOKEN = "abcdefghijklmnopqrstuvwxyz012345";
const orderFormat = defineChannelFormat<{ "order.paid": { number: string } }>({
  kind: "order",
  prefix: "order:",
  key: "token",
  events: ["order.paid"],
});
const cartFormat = defineChannelFormat<{ "cart.changed": Record<string, never> }>({
  kind: "cart",
  prefix: "cart:user:",
  key: "id",
  events: ["cart.changed"],
});
const adminFormat = defineChannelFormat<{ "probe.done": { ok: boolean } }>({
  kind: "probe",
  prefix: "probe:",
  key: "id",
  events: ["probe.done"],
});

const registry = createChannelRegistry([
  defineChannel(orderFormat, { by: "token", exists: (key) => key === TOKEN }),
  defineChannel(cartFormat, { by: "same_user" }),
  defineChannel(adminFormat, { by: "admin" }),
]);

runChannelAuthorizationMatrix(registry, [
  { kind: "order", existingKey: TOKEN, missingKey: "zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz" },
  { kind: "cart", ownerId: 7 },
  { kind: "probe", existingKey: "3" },
]);
runOutboxConformance("memory", async () => createMemoryOutbox());

interface Rig {
  url: string;
  outbox: ReturnType<typeof createMemoryOutbox>;
  hub: ReturnType<typeof createRealtimeHub>;
  open(headers?: Record<string, string>): Promise<Client>;
}
interface Client {
  ws: WebSocket;
  messages: ServerMessage[];
  send(message: object): void;
  next(match: (message: ServerMessage) => boolean): Promise<ServerMessage>;
  closed: Promise<number>;
}

const stops: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const stop of stops.splice(0)) await stop();
});

async function rig(overrides: Partial<HubOptions> = {}): Promise<Rig> {
  const outbox = createMemoryOutbox();
  const hub = createRealtimeHub({
    outbox,
    channels: registry,
    allowedOrigins: ["https://app.test"],
    authenticate: (request) => {
      const user = request.headers.get("x-user");
      return user ? { userId: user, isAdmin: user === "admin", sessionId: `s-${user}` } : null;
    },
    sweepMs: 40,
    tickMs: 20,
    ...overrides,
  });
  const server = Bun.serve<ConnectionData>({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request, bunServer) {
      const upgraded = await hub.upgrade(request, bunServer);
      return upgraded === null ? new Response("ok") : upgraded;
    },
    websocket: hub.websocket,
  });
  await hub.start(server);
  stops.push(async () => {
    await hub.stop();
    await server.stop(true);
  });
  const url = `ws://127.0.0.1:${server.port}/realtime`;
  return {
    url,
    outbox,
    hub,
    async open(headers = {}) {
      const ws = new WebSocket(url, {
        headers: { origin: "https://app.test", ...headers },
      } as never);
      const messages: ServerMessage[] = [];
      const waiters: {
        match: (message: ServerMessage) => boolean;
        resolve: (message: ServerMessage) => void;
      }[] = [];
      ws.onmessage = (event) => {
        const message = JSON.parse(String(event.data)) as ServerMessage;
        messages.push(message);
        for (const waiter of waiters.slice())
          if (waiter.match(message)) {
            waiters.splice(waiters.indexOf(waiter), 1);
            waiter.resolve(message);
          }
      };
      const closed = new Promise<number>((resolve) => {
        ws.onclose = (event) => resolve(event.code);
      });
      await new Promise<void>((resolve, reject) => {
        ws.onopen = () => resolve();
        ws.onerror = () => reject(new Error("socket error"));
      });
      stops.push(() => ws.close());
      return {
        ws,
        messages,
        closed,
        send: (message) => ws.send(JSON.stringify(message)),
        next: (match) =>
          new Promise((resolve, reject) => {
            const found = messages.find(match);
            if (found) return resolve(found);
            waiters.push({ match, resolve });
            setTimeout(
              () => reject(new Error(`timed out; got ${JSON.stringify(messages)}`)),
              2_000,
            );
          }),
      };
    },
  };
}

const eventOf = (id: string) => (message: ServerMessage) =>
  message.type === "event" && message.id === id;

describe("hub over a real socket", () => {
  test("hello, then a first subscription asks the client to resync and live events arrive", async () => {
    const { open, outbox } = await rig();
    const client = await open();
    expect(await client.next((message) => message.type === "hello")).toMatchObject({
      authenticated: false,
    });
    client.send({ type: "subscribe", channel: `order:${TOKEN}` });
    expect(await client.next((message) => message.type === "subscribed")).toMatchObject({
      resync: true,
      cursor: "0",
    });
    const row = await outbox.append({
      channel: `order:${TOKEN}`,
      event: "order.paid",
      payload: { number: "A1" },
    });
    expect(await client.next(eventOf(row.id))).toMatchObject({
      channel: `order:${TOKEN}`,
      event: "order.paid",
      payload: { number: "A1" },
    });
  });

  test("a forbidden channel, a made-up one and a malformed one all answer the same way", async () => {
    const { open } = await rig();
    const client = await open();
    for (const channel of ["probe:3", "order:zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz", "nonsense"])
      client.send({ type: "subscribe", channel });
    await client.next((message) => message.type === "error" && message.channel === "nonsense");
    const errors = client.messages.filter((message) => message.type === "error");
    expect(errors).toHaveLength(3);
    for (const error of errors) expect(error).toMatchObject({ type: "error", code: "forbidden" });
  });

  test("the cart channel is only for its person; an administrator reaches the admin channel", async () => {
    const { open } = await rig();
    const seven = await open({ "x-user": "7" });
    seven.send({ type: "subscribe", channel: "cart:user:7" });
    seven.send({ type: "subscribe", channel: "cart:user:8" });
    await seven.next((message) => message.type === "error" && message.channel === "cart:user:8");
    expect(
      seven.messages.some(
        (message) => message.type === "subscribed" && message.channel === "cart:user:7",
      ),
    ).toBe(true);
    const admin = await open({ "x-user": "admin" });
    admin.send({ type: "subscribe", channel: "probe:3" });
    expect(await admin.next((message) => message.type === "subscribed")).toMatchObject({
      channel: "probe:3",
    });
  });

  test("resume: events after the last seen id are replayed once, in order, then live continues", async () => {
    const { open, outbox } = await rig();
    const channel = `order:${TOKEN}`;
    const first = await outbox.append({ channel, event: "order.paid", payload: { number: "1" } });
    const second = await outbox.append({ channel, event: "order.paid", payload: { number: "2" } });
    const third = await outbox.append({ channel, event: "order.paid", payload: { number: "3" } });
    const client = await open();
    client.send({ type: "subscribe", channel, after: first.id });
    await client.next(eventOf(third.id));
    const frames = client.messages.filter((message) => message.type !== "hello");
    expect(frames.map((message) => (message.type === "event" ? message.id : message.type))).toEqual(
      ["subscribed", second.id, third.id],
    );
    expect(frames[0]).toMatchObject({ resync: false });
    const live = await outbox.append({ channel, event: "order.paid", payload: { number: "4" } });
    await client.next(eventOf(live.id));
  });

  test("a resume from an id that trimmed history cannot cover says resync", async () => {
    const { open, outbox } = await rig();
    const channel = `order:${TOKEN}`;
    for (let index = 0; index < 3; index++) await outbox.append({ channel, event: "order.paid" });
    await outbox.trim(-1);
    await outbox.append({ channel, event: "order.paid" });
    const client = await open();
    client.send({ type: "subscribe", channel, after: "1" });
    expect(await client.next((message) => message.type === "subscribed")).toMatchObject({
      resync: true,
    });
  });

  test("an event whose commit the push path missed is still delivered by the sweep, exactly once", async () => {
    const { open, outbox, hub } = await rig();
    const channel = `order:${TOKEN}`;
    const client = await open();
    client.send({ type: "subscribe", channel });
    await client.next((message) => message.type === "subscribed");
    const row = await outbox.append({ channel, event: "order.paid" });
    await client.next(eventOf(row.id));
    hub.sweep();
    await hub.idle();
    await Bun.sleep(100);
    expect(client.messages.filter(eventOf(row.id))).toHaveLength(1);
  });

  test("a row replayed on resume is not delivered again by the next sweep", async () => {
    const { open, outbox, hub } = await rig();
    const channel = `order:${TOKEN}`;
    const first = await outbox.append({ channel, event: "order.paid" });
    // Committed while no channel was active: the push path ignored it, so the hub has not seen it.
    const missed = await outbox.append({ channel, event: "order.paid" });
    const client = await open();
    client.send({ type: "subscribe", channel, after: first.id });
    await client.next(eventOf(missed.id));
    hub.sweep();
    await hub.idle();
    await Bun.sleep(100);
    expect(client.messages.filter(eventOf(missed.id))).toHaveLength(1);
  });

  test("what was written while nobody was connected is not news to who arrives, but who resumes does not miss it", async () => {
    const { open, outbox, hub } = await rig();
    const channel = `order:${TOKEN}`;
    const late = await outbox.append({ channel, event: "order.paid" });
    const last = await outbox.append({ channel, event: "order.paid" });
    await outbox.append(accessChanged(["7"]));
    const isEvent = (message: ServerMessage) => message.type === "event";

    const fresh = await open({ "x-user": "7" });
    fresh.send({ type: "subscribe", channel });
    await fresh.next((message) => message.type === "subscribed");
    // It saw the last one, and the one before it committed later: nobody told it.
    const back = await open();
    back.send({ type: "subscribe", channel, after: last.id });
    await back.next(eventOf(late.id));
    hub.sweep();
    await hub.idle();
    const live = await outbox.append({ channel, event: "order.paid" });
    for (const client of [fresh, back]) await client.next(eventOf(live.id));

    const idsOf = (client: Client) =>
      client.messages
        .filter(isEvent)
        .map((message) => (message.type === "event" ? message.id : ""));
    expect(idsOf(fresh)).toEqual([live.id]);
    expect(idsOf(back)).toEqual([late.id, live.id]);
    expect(fresh.ws.readyState).toBe(WebSocket.OPEN);
  });

  test("a row that commits after others with a higher id reaches who was away at that moment", async () => {
    const outbox = createMemoryOutbox();
    // The last id belongs to a transaction that is still open: nobody may be told to go on from it.
    const position = async () => ({ latest: "12", oldest: "1", newest: "11" });
    const { open, hub } = await rig({ outbox: { ...outbox, position }, sweepMs: 60_000 });
    const channel = `order:${TOKEN}`;
    const rowOf = (id: string) => ({
      id,
      channel,
      event: "order.paid",
      payload: {},
      createdAt: new Date().toISOString(),
    });
    await open(); // Somebody else keeps the hub reading.
    hub.ingest(rowOf("11"));
    hub.ingest(rowOf("9"));
    const back = await open();
    back.send({ type: "subscribe", channel, after: "11" });
    await back.next(eventOf("9"));
    const fresh = await open();
    fresh.send({ type: "subscribe", channel });
    expect(await fresh.next((message) => message.type === "subscribed")).toMatchObject({
      cursor: "11",
    });
  });

  test("an event that arrives while the hub is still reading the last seconds does not hide an older one", async () => {
    const reading = Promise.withResolvers<void>();
    const outbox = createMemoryOutbox();
    const readRecent: typeof outbox.readRecent = async (...query) => {
      await reading.promise;
      return outbox.readRecent(...query);
    };
    const { open, hub } = await rig({ outbox: { ...outbox, readRecent }, sweepMs: 60_000 });
    const channel = `order:${TOKEN}`;
    const late = await outbox.append({ channel, event: "order.paid" });
    const last = await outbox.append({ channel, event: "order.paid" });
    const opening = open();
    hub.sweep();
    hub.ingest(late);
    hub.ingest(last);
    reading.resolve();
    const back = await opening;
    back.send({ type: "subscribe", channel, after: last.id });
    await back.next(eventOf(late.id));
  });

  test("what commits just after the last one left reaches them when they are back", async () => {
    let at = Date.now();
    const channel = `order:${TOKEN}`;
    const rowOf = (id: string) => ({
      id,
      channel,
      event: "order.paid",
      payload: {},
      createdAt: new Date(at).toISOString(),
    });
    let recent = [rowOf("5")];
    const outbox = {
      ...createMemoryOutbox(),
      position: async () => ({ latest: "5", oldest: "1", newest: "5" }),
      readRecent: async () => recent,
    };
    const { open, hub } = await rig({ outbox, sweepMs: 60_000, now: () => at });
    const only = await open();
    only.ws.close();
    await only.closed;
    at += 20_000;
    recent = [rowOf("4"), rowOf("5")];
    hub.sweep();
    await hub.idle();
    // By the time they are back it is no longer among the last seconds.
    at += 20_000;
    recent = [];
    hub.sweep();
    const back = await open();
    back.send({ type: "subscribe", channel, after: "5" });
    await back.next(eventOf("4"));
  });

  test("a resume bigger than a socket may hold says resync, instead of closing it over and over", async () => {
    const { open, outbox } = await rig({ limits: { backpressureBytes: 4_000 } });
    const channel = `order:${TOKEN}`;
    const first = await outbox.append({ channel, event: "order.paid" });
    for (let index = 0; index < 5; index++)
      await outbox.append({ channel, event: "order.paid", payload: { note: "x".repeat(1_000) } });
    const back = await open();
    back.send({ type: "subscribe", channel, after: first.id });
    expect(await back.next((message) => message.type === "subscribed")).toMatchObject({
      resync: true,
    });
  });

  test("a read that never answers does not stop the next ones, nor the hub from stopping", async () => {
    const outbox = createMemoryOutbox();
    let isHung = false;
    const never = new Promise<never>(() => {});
    const { open, hub } = await rig({
      outbox: {
        ...outbox,
        listen: async () => ({ unlisten: () => undefined }),
        readRecent: (...query) => (isHung ? never : outbox.readRecent(...query)),
      },
      sweepMs: 60_000,
      readTimeoutMs: 20,
    });
    const channel = `order:${TOKEN}`;
    const client = await open();
    client.send({ type: "subscribe", channel });
    await client.next((message) => message.type === "subscribed");
    isHung = true;
    hub.sweep();
    await hub.idle();
    isHung = false;
    const event = await outbox.append({ channel, event: "order.paid" });
    hub.sweep();
    await client.next(eventOf(event.id));
    isHung = true;
    hub.sweep();
    await hub.stop();
  });

  test("what one screen missed long ago is replayed to it alone, not told as news to who is on the channel", async () => {
    let clock = Date.now();
    const outbox = createMemoryOutbox({ now: () => clock });
    const { open, hub } = await rig({ outbox, now: () => clock });
    const channel = `order:${TOKEN}`;
    const rows: OutboxRow[] = [];
    for (let index = 0; index < 3; index++)
      rows.push(await outbox.append({ channel, event: "order.paid" }));
    clock += 600_000;
    const fresh = await open();
    fresh.send({ type: "subscribe", channel });
    await fresh.next((message) => message.type === "subscribed");
    const back = await open();
    back.send({ type: "subscribe", channel, after: rows[0]?.id });
    await back.next(eventOf(rows[2]?.id as string));
    const live = await outbox.append({ channel, event: "order.paid" });
    for (const client of [fresh, back]) await client.next(eventOf(live.id));
    const idsOf = (client: Client) =>
      client.messages.flatMap((message) => (message.type === "event" ? [message.id] : []));
    expect(idsOf(fresh)).toEqual([live.id]);
    expect(idsOf(back)).toEqual([rows[1]?.id as string, rows[2]?.id as string, live.id]);
    await hub.idle();
  });

  test("a sweep window longer than two minutes does not deliver the same row again", async () => {
    let clock = Date.now();
    const outbox = createMemoryOutbox({ now: () => clock });
    const { open, hub } = await rig({
      outbox,
      now: () => clock,
      sweepWindowSeconds: 300,
      sweepMs: 60_000,
    });
    const channel = `order:${TOKEN}`;
    const client = await open();
    client.send({ type: "subscribe", channel });
    await client.next((message) => message.type === "subscribed");
    const row = await outbox.append({ channel, event: "order.paid" });
    await client.next(eventOf(row.id));
    clock += 130_000;
    hub.sweep();
    await hub.idle();
    const live = await outbox.append({ channel, event: "order.paid" });
    await client.next(eventOf(live.id));
    expect(
      client.messages.flatMap((message) => (message.type === "event" ? [message.id] : [])),
    ).toEqual([row.id, live.id]);
  });

  test("a subscription whose replay never answers says unavailable, so the client asks again", async () => {
    const outbox = createMemoryOutbox();
    let isHung = true;
    const { open } = await rig({
      outbox: {
        ...outbox,
        position: () => (isHung ? new Promise(() => {}) : outbox.position()),
      },
      readTimeoutMs: 1,
    });
    const channel = `order:${TOKEN}`;
    const client = await open();
    client.send({ type: "subscribe", channel });
    expect(await client.next((message) => message.type === "error")).toEqual({
      type: "error",
      code: "unavailable",
      channel,
    });
    isHung = false;
    client.send({ type: "subscribe", channel });
    await client.next((message) => message.type === "subscribed");
  });

  test("more missed rows than a replay holds say resync, and no page of them is taken for news", async () => {
    const { open, outbox, hub } = await rig({ sweepMs: 60_000 });
    const channel = `order:${TOKEN}`;
    for (let index = 0; index < 1_500; index++)
      await outbox.append({ channel, event: "order.paid" });
    const { latest } = await outbox.position();
    const fresh = await open();
    const back = await open();
    fresh.send({ type: "subscribe", channel });
    back.send({ type: "subscribe", channel, after: latest });
    expect(await back.next((message) => message.type === "subscribed")).toMatchObject({
      resync: true,
    });
    await fresh.next((message) => message.type === "subscribed");
    hub.sweep();
    await hub.idle();
    const live = await outbox.append({ channel, event: "order.paid" });
    for (const client of [fresh, back]) {
      await client.next(eventOf(live.id));
      expect(client.messages.filter((message) => message.type === "event")).toHaveLength(1);
    }
  });

  test("an outbox that fails or hangs refuses the handshake, holds no place, and the next one tries again", async () => {
    const outbox = createMemoryOutbox();
    let read: () => Promise<OutboxRow[]> = () => Promise.reject(new Error("down"));
    const errors: string[] = [];
    const { url, hub } = await rig({
      outbox: { ...outbox, readRecent: () => read() },
      sweepMs: 60_000,
      readTimeoutMs: 30,
      limits: { maxConnectionsPerIp: 2 },
      onError: (event) => errors.push(event),
    });
    const knock = async () =>
      (
        await fetch(url.replace("ws:", "http:"), {
          headers: {
            origin: "https://app.test",
            connection: "Upgrade",
            upgrade: "websocket",
            "sec-websocket-version": "13",
            "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==",
          },
        })
      ).status;
    expect(await knock()).toBe(503);
    const hung = Promise.withResolvers<OutboxRow[]>();
    read = () => hung.promise;
    // The same place again and again: a handshake that gave up must have left it.
    for (let turn = 0; turn < 2; turn++)
      expect(await Promise.all([knock(), knock()])).toEqual([503, 503]);
    expect(new Set(errors)).toEqual(new Set(["realtime_catch_up_failed"]));
    read = () => Promise.resolve([]);
    const ws = new WebSocket(url, { headers: { origin: "https://app.test" } } as never);
    await new Promise((resolve, reject) => {
      ws.onopen = resolve;
      ws.onclose = reject;
    });
    // The read that was given up answers at last: what it brings is not news.
    const createdAt = new Date().toISOString();
    hung.resolve([
      { id: "1", channel: `order:${TOKEN}`, event: "order.paid", payload: {}, createdAt },
    ]);
    await Bun.sleep(0);
    expect(hub.stats().seen).toBe(0);
    ws.close();
  });

  test("a numeric session id is accepted and checked as text", async () => {
    const checked: string[][] = [];
    const { open } = await rig({
      authenticate: () => ({ userId: "1", isAdmin: false, sessionId: 42 }),
      checkSessions: async (ids) => {
        checked.push(ids);
        return new Set();
      },
      sessionCheckMs: 10,
    });
    const client = await open();
    expect(await client.closed).toBe(4401);
    expect(checked[0]).toEqual(["42"]);
  });

  test("unsubscribed sockets get nothing and the channel goes idle", async () => {
    const { open, outbox, hub } = await rig();
    const channel = `order:${TOKEN}`;
    const client = await open();
    client.send({ type: "subscribe", channel });
    await client.next((message) => message.type === "subscribed");
    expect(hub.stats().channels).toBe(1);
    client.send({ type: "unsubscribe", channel });
    await client.next((message) => message.type === "unsubscribed");
    expect(hub.stats().channels).toBe(0);
    await outbox.append({ channel, event: "order.paid" });
    await Bun.sleep(80);
    expect(client.messages.some((message) => message.type === "event")).toBe(false);
  });

  test("a payload over the limit goes out empty (the screen reads HTTP)", async () => {
    const { open, outbox } = await rig({ limits: { maxPayloadBytes: 50 } });
    const channel = `order:${TOKEN}`;
    const client = await open();
    client.send({ type: "subscribe", channel });
    await client.next((message) => message.type === "subscribed");
    const row = await outbox.append({
      channel,
      event: "order.paid",
      payload: { number: "x".repeat(500) },
    });
    expect(await client.next(eventOf(row.id))).toMatchObject({ payload: {} });
  });
});

describe("limits and safety", () => {
  test("a handshake from a foreign origin is refused", async () => {
    const { url } = await rig();
    const response = await fetch(url.replace("ws:", "http:"), {
      headers: {
        upgrade: "websocket",
        connection: "upgrade",
        origin: "https://evil.test",
        "sec-websocket-key": "x",
        "sec-websocket-version": "13",
      },
    });
    expect(response.status).toBe(403);
  });
  test("too many connections from one address are refused with 429", async () => {
    const { open, url } = await rig({ limits: { maxConnectionsPerIp: 2 } });
    await open();
    await open();
    const response = await fetch(url.replace("ws:", "http:"), {
      headers: {
        upgrade: "websocket",
        connection: "upgrade",
        origin: "https://app.test",
        "sec-websocket-key": "x",
        "sec-websocket-version": "13",
      },
    });
    expect(response.status).toBe(429);
  });
  test("handshakes that arrive together do not slip past the cap while each one is being authenticated", async () => {
    const { open } = await rig({
      limits: { maxConnectionsPerIp: 2 },
      authenticate: async () => {
        await Bun.sleep(30);
        return null;
      },
    });
    const results = await Promise.allSettled(Array.from({ length: 6 }, () => open()));
    expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(2);
  });
  test("a handshake that is refused gives its place back", async () => {
    let isDown = true;
    const { open } = await rig({
      limits: { maxConnectionsPerIp: 1 },
      authenticate: () => {
        if (isDown) throw new Error("database down");
        return null;
      },
    });
    await expect(open()).rejects.toThrow("socket error");
    isDown = false;
    await open();
  });
  test("invalid frames get an error; a flood is closed with policy violation", async () => {
    const { open } = await rig({ limits: { messageBurst: 3, messagesPerSecond: 0 } });
    const client = await open();
    client.ws.send("not json");
    expect(await client.next((message) => message.type === "error")).toMatchObject({
      code: "invalid_message",
    });
    client.ws.send("again");
    client.ws.send("again");
    client.ws.send("again");
    expect(await client.closed).toBe(1008);
  });
  test("the subscription cap holds even for a burst of subscribes", async () => {
    const { open } = await rig();
    const client = await open({ "x-user": "admin" });
    for (let index = 1; index <= 20; index++)
      client.send({ type: "subscribe", channel: `probe:${index}` });
    await client.next(
      (message) => message.type === "error" && message.code === "too_many_subscriptions",
    );
    await Bun.sleep(100);
    expect(client.messages.filter((message) => message.type === "subscribed")).toHaveLength(16);
  });
  test("the cap can be raised, and a screen that resumes that many channels is not taken for a flood", async () => {
    const { open } = await rig({ limits: { maxSubscriptionsPerConnection: 60 } });
    const client = await open({ "x-user": "admin" });
    for (let index = 1; index <= 61; index++)
      client.send({ type: "subscribe", channel: `probe:${index}` });
    await client.next(
      (message) => message.type === "error" && message.code === "too_many_subscriptions",
    );
    await client.next((message) => message.type === "subscribed" && message.channel === "probe:60");
    expect(client.ws.readyState).toBe(WebSocket.OPEN);
  });
  test("sessions are checked in ONE batched call and a dead session is closed with 4401", async () => {
    const calls: string[][] = [];
    const { open } = await rig({
      sessionCheckMs: 30,
      checkSessions: async (ids) => {
        calls.push([...ids].sort());
        return new Set(ids.filter((id) => id !== "s-8"));
      },
    });
    const seven = await open({ "x-user": "7" });
    const eight = await open({ "x-user": "8" });
    const nine = await open({ "x-user": "9" });
    expect(await eight.closed).toBe(4401);
    expect(calls[0]).toEqual(["s-7", "s-8", "s-9"]);
    expect(seven.ws.readyState).toBe(WebSocket.OPEN);
    expect(nine.ws.readyState).toBe(WebSocket.OPEN);
  });
  test("a revoked authorization on a resubscribe drops the earlier subscription", async () => {
    let allowed = true;
    const flaky = createChannelRegistry([
      defineChannel(orderFormat, { by: "token", exists: () => allowed }),
    ]);
    const { open, outbox } = await rig({ channels: flaky });
    const channel = `order:${TOKEN}`;
    const client = await open();
    client.send({ type: "subscribe", channel });
    await client.next((message) => message.type === "subscribed");
    allowed = false;
    client.send({ type: "subscribe", channel });
    await client.next((message) => message.type === "error");
    await outbox.append({ channel, event: "order.paid" });
    await Bun.sleep(100);
    expect(client.messages.some((message) => message.type === "event")).toBe(false);
  });
  test("leaving and asking again: the first answer, late and failed, does not undo the second", async () => {
    let calls = 0;
    const slow = createChannelRegistry([
      defineChannel(orderFormat, {
        by: "token",
        exists: async () => {
          calls += 1;
          if (calls > 1) return true;
          await Bun.sleep(60);
          throw new Error("database down");
        },
      }),
    ]);
    const { open, outbox } = await rig({ channels: slow });
    const channel = `order:${TOKEN}`;
    const client = await open();
    client.send({ type: "subscribe", channel });
    client.send({ type: "unsubscribe", channel });
    client.send({ type: "subscribe", channel });
    await client.next((message) => message.type === "subscribed");
    await Bun.sleep(100);
    await outbox.append({ channel, event: "order.paid" });
    await client.next((message) => message.type === "event");
    expect(client.messages.some((message) => message.type === "error")).toBe(false);
  });
  test("a name that nobody writes to is refused, instead of being a subscription that never hears", async () => {
    const taskFormat = defineChannelFormat<{ x: unknown }>({
      kind: "task",
      prefix: "task:",
      key: "uuid",
      events: ["x"],
    });
    const { open } = await rig({
      channels: createChannelRegistry([defineChannel(taskFormat, { by: "public" })]),
    });
    const client = await open();
    const name = taskFormat.name("0b5c1a52-7a0e-4a53-9d59-0f1f6f3f9a10");
    client.send({ type: "subscribe", channel: name.replace("0b5c", "0B5C") });
    await client.next((message) => message.type === "error" && message.code === "forbidden");
    client.send({ type: "subscribe", channel: name });
    await client.next((message) => message.type === "subscribed");
  });
  test("a person whose access changed is sent to come in again, and what they lost is refused", async () => {
    const admins = new Set(["7", "8"]);
    const { open, outbox } = await rig({
      authenticate: (request) => {
        const userId = request.headers.get("x-user");
        return userId ? { userId, isAdmin: admins.has(userId) } : null;
      },
    });
    const probe = { type: "subscribe", channel: "probe:3" };
    const isLive = (message: ServerMessage) => message.type === "subscribed";
    const seven = await open({ "x-user": "7" });
    const eight = await open({ "x-user": "8" });
    for (const client of [seven, eight]) {
      client.send(probe);
      await client.next(isLive);
    }
    admins.delete("7");
    await outbox.append(accessChanged(["7"]));
    await outbox.append({ channel: "probe:3", event: "probe.done" });

    expect(await seven.closed).toBe(4403);
    await eight.next((message) => message.type === "event");
    expect(seven.messages.some((message) => message.type === "event")).toBe(false);
    // Nobody else hears about it.
    expect(JSON.stringify(eight.messages)).not.toContain("access");

    const back = await open({ "x-user": "7" });
    back.send(probe);
    expect(await back.next((message) => message.type === "error")).toMatchObject({
      code: "forbidden",
    });
  });
  test("an access change that lands during the handshake, or before any subscription, is not missed", async () => {
    const admins = new Set(["7"]);
    let letIn = () => {};
    const gate = new Promise<void>((resolve) => (letIn = resolve));
    const { open, outbox, hub } = await rig({
      sweepMs: 60_000,
      authenticate: async (request) => {
        const userId = request.headers.get("x-user") ?? "";
        const isAdmin = admins.has(userId);
        if (userId === "7") await gate;
        return { userId, isAdmin };
      },
    });
    // Nobody else is connected: the handshake alone keeps the hub reading.
    const late = open({ "x-user": "7" });
    await Bun.sleep(20);
    admins.delete("7");
    await outbox.append(accessChanged(["7"]));
    await Bun.sleep(20);
    await hub.idle();
    letIn();
    expect(await (await late).closed).toBe(4403);

    const idle = await open({ "x-user": "8" });
    await outbox.append(accessChanged([8]));
    expect(await idle.closed).toBe(4403);
  });
});

describe("cutting access now", () => {
  const channel = `order:${TOKEN}`;
  const rowOf = (id: number, on = channel): OutboxRow => ({
    id: String(id),
    channel: on,
    event: "order.paid",
    payload: { number: String(id) },
    createdAt: new Date().toISOString(),
  });
  const heard = (client: Client) =>
    client.messages.flatMap((message) => (message.type === "event" ? [Number(message.id)] : []));
  const bySession = (request: Request) => {
    const userId = request.headers.get("x-user");
    return userId
      ? { userId, isAdmin: false, sessionId: request.headers.get("x-session") ?? `s-${userId}` }
      : null;
  };
  async function listening(client: Client, on = channel) {
    client.send({ type: "subscribe", channel: on });
    await client.next((message) => message.type === "subscribed" && message.channel === on);
  }

  test("disconnect by person: the next event does not reach them, nor does anything they ask for, and the others keep hearing", async () => {
    const { open, hub } = await rig();
    const seven = await open({ "x-user": "7" });
    const eight = await open({ "x-user": "8" });
    const sevenAgain = await open({ "x-user": "7" });
    for (const client of [seven, eight, sevenAgain]) await listening(client);

    hub.ingest(rowOf(1001));
    expect(hub.disconnect({ userId: 7 })).toBe(2);
    hub.ingest(rowOf(1002));
    hub.ingest(rowOf(1003));

    expect(await seven.closed).toBe(4401);
    expect(await sevenAgain.closed).toBe(4401);
    await eight.next(eventOf("1003"));
    expect(heard(eight)).toEqual([1001, 1002, 1003]);
    expect(heard(seven)).not.toContain(1002);
    expect(heard(sevenAgain)).not.toContain(1003);
    expect(eight.ws.readyState).toBe(WebSocket.OPEN);
    expect(hub.stats().connections).toBe(1);
  });

  test("disconnect by session: the same person on another session keeps hearing", async () => {
    const { open, hub } = await rig({ authenticate: bySession });
    const phone = await open({ "x-user": "7", "x-session": "phone" });
    const laptop = await open({ "x-user": "7", "x-session": "laptop" });
    await listening(phone);
    await listening(laptop);

    expect(hub.disconnect({ sessionId: "phone" })).toBe(1);
    hub.ingest(rowOf(2001));

    expect(await phone.closed).toBe(4401);
    await laptop.next(eventOf("2001"));
    expect(heard(phone)).toEqual([]);
    expect(laptop.ws.readyState).toBe(WebSocket.OPEN);
  });

  test("a cut in the middle of a batch of events: what came before may arrive, nothing after does", async () => {
    const { open, hub } = await rig();
    const cut = await open({ "x-user": "7" });
    const kept = await open({ "x-user": "8" });
    await listening(cut);
    await listening(kept);

    for (let id = 3001; id <= 3020; id += 1) hub.ingest(rowOf(id));
    hub.disconnect({ userId: "7" });
    for (let id = 3021; id <= 3040; id += 1) hub.ingest(rowOf(id));

    await kept.next(eventOf("3040"));
    expect(heard(kept)).toHaveLength(40);
    await cut.closed;
    expect(heard(cut).filter((id) => id > 3020)).toEqual([]);
  });

  test("a handshake already being authenticated when the cut is made is closed as it opens, and a later one is not", async () => {
    let letIn = () => {};
    const gate = new Promise<void>((resolve) => (letIn = resolve));
    const { open, hub } = await rig({
      authenticate: async (request) => {
        const principal = bySession(request);
        if (request.headers.get("x-slow")) await gate;
        return principal;
      },
    });
    const slow = open({ "x-user": "7", "x-slow": "1", "x-session": "a" });
    await Bun.sleep(30);
    expect(hub.disconnect({ userId: 7 })).toBe(0);
    letIn();
    expect(await (await slow).closed).toBe(4401);

    const signedInAgain = await open({ "x-user": "7", "x-session": "b" });
    await listening(signedInAgain);
    expect(signedInAgain.ws.readyState).toBe(WebSocket.OPEN);
  });

  test("a cut needs a person or a session, never neither and never both", async () => {
    const { hub } = await rig();
    expect(() => hub.disconnect({} as never)).toThrow(TypeError);
    expect(() => hub.disconnect({ userId: undefined } as never)).toThrow(TypeError);
    expect(() => hub.disconnect({ userId: "7", sessionId: "s" } as never)).toThrow(TypeError);
    expect(() => hub.disconnect({ userId: "" })).toThrow(TypeError);
    await expect(hub.revalidate({} as never)).rejects.toThrow(TypeError);
  });

  describe("revalidate", () => {
    const projectFormat = defineChannelFormat<{ "project.changed": Record<string, never> }>({
      kind: "project",
      prefix: "project:",
      key: "id",
      events: ["project.changed"],
    });
    const members = new Map<string, Set<string>>();
    const projects = createChannelRegistry([
      defineChannel(projectFormat, {
        by: "owner_or_admin",
        owns: (key, userId) => members.get(key)?.has(String(userId)) ?? false,
      }),
    ]);
    const projectRow = (id: number, project: string): OutboxRow => ({
      id: String(id),
      channel: projectFormat.name(project),
      event: "project.changed",
      payload: {},
      createdAt: new Date().toISOString(),
    });
    const isForbidden = (on: string) => (message: ServerMessage) =>
      message.type === "error" && message.code === "forbidden" && message.channel === on;

    test("what is no longer allowed is dropped and refused; what still is stays, with nothing resent and nothing missed", async () => {
      members.set("1", new Set(["7", "8"]));
      members.set("2", new Set(["7"]));
      const { open, hub } = await rig({ channels: projects, authenticate: bySession });
      const seven = await open({ "x-user": "7" });
      const eight = await open({ "x-user": "8" });
      for (const client of [seven, eight]) await listening(client, "project:1");
      await listening(seven, "project:2");
      const frames = seven.messages.length;

      members.get("1")?.delete("7");
      expect(await hub.revalidate({ userId: 7 })).toBe(1);
      await seven.next(isForbidden("project:1"));
      hub.ingest(projectRow(4001, "1"));
      hub.ingest(projectRow(4002, "2"));

      await seven.next(eventOf("4002"));
      await eight.next(eventOf("4001"));
      expect(heard(seven)).toEqual([4002]);
      expect(seven.messages.length).toBe(frames + 2);
      expect(seven.ws.readyState).toBe(WebSocket.OPEN);
      expect(hub.stats().channels).toBe(2);
    });

    test("only the person or session named is asked again", async () => {
      members.set("1", new Set());
      const { open, hub } = await rig({ channels: projects, authenticate: bySession });
      const seven = await open({ "x-user": "7", "x-session": "a" });
      const sevenOther = await open({ "x-user": "7", "x-session": "b" });
      // They hear it while it is allowed; access is taken away without the hub being told, then it asks about one session.
      members.set("1", new Set(["7"]));
      for (const client of [seven, sevenOther]) await listening(client, "project:1");
      members.set("1", new Set());

      expect(await hub.revalidate({ sessionId: "a" })).toBe(1);
      hub.ingest(projectRow(5001, "1"));
      await sevenOther.next(eventOf("5001"));
      expect(heard(seven)).toEqual([]);
    });

    test("the administrator flag the person has now is the one asked with", async () => {
      members.set("9", new Set());
      const adminChannel = "project:9";
      const { open, hub } = await rig({
        channels: projects,
        authenticate: (request) => ({
          userId: request.headers.get("x-user") ?? "",
          isAdmin: true,
        }),
      });
      const seven = await open({ "x-user": "7" });
      await listening(seven, adminChannel);

      expect(await hub.revalidate({ userId: 7 })).toBe(0);
      expect(await hub.revalidate({ userId: 7 }, { isAdmin: false })).toBe(1);
      await seven.next(isForbidden(adminChannel));
      hub.ingest(projectRow(6001, "9"));
      await Bun.sleep(50);
      expect(heard(seven)).toEqual([]);
    });

    test("while the answer is awaited the person still hears; once it resolves, they do not", async () => {
      members.set("1", new Set(["7"]));
      let letGo = () => {};
      const gate = new Promise<void>((resolve) => (letGo = resolve));
      let isChecking = false;
      const slow = createChannelRegistry([
        defineChannel(projectFormat, {
          by: "owner",
          owns: async (key, userId) => {
            if (isChecking) await gate;
            return members.get(key)?.has(String(userId)) ?? false;
          },
        }),
      ]);
      const { open, hub } = await rig({ channels: slow, authenticate: bySession });
      const seven = await open({ "x-user": "7" });
      const eight = await open({ "x-user": "8" });
      members.get("1")?.add("8");
      await listening(seven, "project:1");
      await listening(eight, "project:1");

      members.get("1")?.delete("7");
      isChecking = true;
      const revalidating = hub.revalidate({ userId: 7 });
      hub.ingest(projectRow(7001, "1"));
      letGo();
      expect(await revalidating).toBe(1);
      hub.ingest(projectRow(7002, "1"));

      await eight.next(eventOf("7002"));
      await seven.next(isForbidden("project:1"));
      expect(heard(seven)).not.toContain(7002);
    });

    test("a subscription still being authorised when access is taken away does not end up subscribed", async () => {
      members.set("1", new Set(["7"]));
      let letGo = () => {};
      const gate = new Promise<void>((resolve) => (letGo = resolve));
      let calls = 0;
      const slow = createChannelRegistry([
        defineChannel(projectFormat, {
          by: "owner",
          owns: async (key, userId) => {
            calls += 1;
            // The first answer is read before the change and arrives after it.
            const before = members.get(key)?.has(String(userId)) ?? false;
            if (calls === 1) await gate;
            return calls === 1 ? before : (members.get(key)?.has(String(userId)) ?? false);
          },
        }),
      ]);
      const { open, hub } = await rig({ channels: slow, authenticate: bySession });
      const seven = await open({ "x-user": "7" });
      seven.send({ type: "subscribe", channel: "project:1" });
      await Bun.sleep(30);

      members.get("1")?.delete("7");
      const revalidating = hub.revalidate({ userId: 7 });
      letGo();
      expect(await revalidating).toBe(1);
      hub.ingest(projectRow(8001, "1"));
      await Bun.sleep(50);
      expect(heard(seven)).toEqual([]);
      expect(seven.messages.some((message) => message.type === "subscribed")).toBe(false);
    });

    test("a check that fails drops the subscription and says unavailable, so the client asks again", async () => {
      members.set("1", new Set(["7"]));
      let isDown = false;
      const flaky = createChannelRegistry([
        defineChannel(projectFormat, {
          by: "owner",
          owns: (key, userId) => {
            if (isDown) throw new Error("database down");
            return members.get(key)?.has(String(userId)) ?? false;
          },
        }),
      ]);
      const errors: string[] = [];
      const { open, hub } = await rig({
        channels: flaky,
        authenticate: bySession,
        onError: (event) => errors.push(event),
      });
      const seven = await open({ "x-user": "7" });
      await listening(seven, "project:1");

      isDown = true;
      expect(await hub.revalidate({ userId: 7 })).toBe(0);
      await seven.next((message) => message.type === "error" && message.code === "unavailable");
      expect(errors).toEqual(["realtime_revalidate_failed"]);
      hub.ingest(projectRow(9001, "1"));
      await Bun.sleep(50);
      expect(heard(seven)).toEqual([]);
    });
  });
});

describe("declarations", () => {
  test("two channels cannot share a kind or a prefix", () => {
    const again = defineChannelFormat<{ x: unknown }>({
      kind: "order",
      prefix: "other:",
      key: "id",
      events: ["x"],
    });
    expect(() =>
      createChannelRegistry([
        defineChannel(orderFormat, { by: "admin" }),
        defineChannel(again, { by: "admin" }),
      ]),
    ).toThrow("declared twice");
    const clash = defineChannelFormat<{ x: unknown }>({
      kind: "clash",
      prefix: "order:",
      key: "id",
      events: ["x"],
    });
    expect(() =>
      createChannelRegistry([
        defineChannel(orderFormat, { by: "admin" }),
        defineChannel(clash, { by: "admin" }),
      ]),
    ).toThrow("same prefix");
  });
  test("a name that fits two declarations belongs to the most specific one, whatever the order they were declared in", async () => {
    const room = defineChannel(
      defineChannelFormat<{ said: object }>({
        kind: "room",
        prefix: "room:",
        key: "identifier",
        events: ["said"],
      }),
      { by: "public" },
    );
    const staff = defineChannel(
      defineChannelFormat<{ said: object }>({
        kind: "room-staff",
        prefix: "room:",
        suffix: "-staff",
        key: "identifier",
        events: ["said"],
      }),
      { by: "admin" },
    );
    for (const channels of [
      createChannelRegistry([room, staff]),
      createChannelRegistry([staff, room]),
    ]) {
      const parsed = channels.parse(staff.format.name("5"));
      expect(parsed).toEqual({ kind: "room-staff", key: "5" });
      expect(
        await channels.canSubscribe({ userId: null, isAdmin: false }, parsed as ParsedChannel),
      ).toBe(false);
      expect(channels.parse("room:5")).toEqual({ kind: "room", key: "5" });
    }
  });
  test("a token channel must say how the thing is looked up", () => {
    expect(() => defineChannel(orderFormat, { by: "token" } as never)).toThrow("exists(key)");
  });
  test("the identifier shape accepts letters, digits, dash and underscore only, bounded", () => {
    const format = defineChannelFormat<{ x: unknown }>({
      kind: "ref",
      prefix: "ref:",
      key: "identifier",
      events: ["x"],
    });
    expect(format.parse("ref:ABC-1234")).toBe("ABC-1234");
    expect(format.parse("ref:ab_c9")).toBe("ab_c9");
    expect(format.parse("ref:")).toBeNull();
    expect(format.parse("ref:a b")).toBeNull();
    expect(format.parse("ref:a:b")).toBeNull();
    expect(format.parse(`ref:${"a".repeat(65)}`)).toBeNull();
  });
  test("channel names are built and parsed by the same declaration", () => {
    expect(orderFormat.name(TOKEN)).toBe(`order:${TOKEN}`);
    expect(orderFormat.parse(`order:${TOKEN}`)).toBe(TOKEN);
    expect(orderFormat.parse("order:short")).toBeNull();
    expect(cartFormat.parse("cart:user:0")).toBeNull();
    expect(cartFormat.name(7)).toBe("cart:user:7");
  });
  test("a key has one name however it is written, so who writes and who listens meet on one channel", () => {
    const format = defineChannelFormat<{ x: unknown }>({
      kind: "task",
      prefix: "task:",
      key: "uuid",
      events: ["x"],
    });
    const id = "0b5c1a52-7a0e-4a53-9d59-0f1f6f3f9a10";
    expect(format.name(id.toUpperCase())).toBe(`task:${id}`);
  });
});

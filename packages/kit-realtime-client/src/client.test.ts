import { describe, expect, test } from "bun:test";
import {
  CloseCode,
  defineChannelFormat,
  type EventMessage,
} from "@tropicalhub/kit-realtime/protocol";
import { createRealtimeClient, subscribeTo, type Subscriber } from "./client.ts";
import { createFakeRealtimeClient, createFakeSocketHarness, FakeSocket } from "./testing.ts";

const event = (id: string): EventMessage => ({
  type: "event",
  channel: "order:t",
  id,
  event: "order.paid",
  payload: {},
  at: "2026-01-01T00:00:00.000Z",
});

function recorder(extra: Partial<Subscriber> = {}) {
  const log = { events: [] as string[], resyncs: 0, forbidden: 0 };
  const subscriber: Subscriber = {
    onEvent: (message) => void log.events.push(message.id),
    onResync: () => void (log.resyncs += 1),
    onForbidden: () => void (log.forbidden += 1),
    ...extra,
  };
  return { log, subscriber };
}

describe("realtime client", () => {
  test("resumes from the last id seen, drops repeated events, and asks the screen to refetch only when the server says so", async () => {
    const h = createFakeSocketHarness();
    const { log, subscriber } = recorder();
    h.client.subscribe("order:t", subscriber);
    h.last().open();
    expect(h.last().sent).toEqual([{ type: "subscribe", channel: "order:t" }]);
    h.last().receive({ type: "subscribed", channel: "order:t", cursor: "10", resync: true });
    expect(log.resyncs).toBe(1);
    h.last().receive(event("11"));
    h.last().receive(event("12"));
    h.last().receive(event("12"));
    expect(log.events).toEqual(["11", "12"]);

    h.last().drop();
    await h.advance(1_000);
    expect(h.sockets).toHaveLength(2);
    h.last().open();
    expect(h.last().sent).toEqual([{ type: "subscribe", channel: "order:t", after: "12" }]);
    h.last().receive({ type: "subscribed", channel: "order:t", cursor: "20", resync: false });
    h.last().receive(event("12"));
    h.last().receive(event("13"));
    expect(log).toMatchObject({ events: ["11", "12", "13"], resyncs: 1 });
  });

  test("backoff grows with each failed attempt, and a successful hello resets it", async () => {
    const h = createFakeSocketHarness();
    h.client.subscribe("order:t", recorder().subscriber);
    h.last().drop();
    await h.advance(749);
    expect(h.sockets).toHaveLength(1);
    await h.advance(1); // first wait: 0.75 * 1 s (jitter fixed at the middle)
    expect(h.sockets).toHaveLength(2);
    h.last().drop();
    await h.advance(1_499);
    expect(h.sockets).toHaveLength(2);
    await h.advance(1); // second wait doubles: 0.75 * 2 s
    expect(h.sockets).toHaveLength(3);
    h.last().open();
    h.last().drop();
    await h.advance(750);
    expect(h.sockets).toHaveLength(4);
  });

  test("a server that says hello and drops the connection every time is asked less and less, and the screen polls", async () => {
    const h = createFakeSocketHarness({ maxDelayMs: 64_000 });
    let polls = 0;
    const { subscriber } = recorder({ poll: async () => void (polls += 1) });
    h.client.subscribe("order:t", subscriber);
    const waits: number[] = [];
    for (let round = 0; round < 5; round++) {
      h.last().open();
      h.last().drop(CloseCode.PolicyViolation);
      const opened = h.sockets.length;
      let waited = 0;
      for (; h.sockets.length === opened; waited += 750) await h.advance(750);
      waits.push(waited);
    }
    expect(waits).toEqual([750, 1_500, 3_000, 6_000, 12_000]);
    expect(polls).toBeGreaterThan(0);
    // One that lasts until a heartbeat is a working connection again.
    h.last().open();
    h.last().receive({ type: "heartbeat" });
    h.last().drop();
    const opened = h.sockets.length;
    await h.advance(750);
    expect(h.sockets).toHaveLength(opened + 1);
  });

  test("polls while the socket is down, stops when it is back, and honours the wait the route asks for", async () => {
    const h = createFakeSocketHarness();
    let polls = 0;
    const { subscriber } = recorder({
      poll: async () => {
        polls += 1;
        return 5;
      },
    });
    h.client.subscribe("quote:q", subscriber);
    h.last().drop();
    await h.advance(2_000);
    h.last().drop();
    await h.advance(0);
    expect(h.client.status()).toBe("polling");
    expect(polls).toBeGreaterThanOrEqual(1);
    const before = polls;
    await h.advance(4_900);
    expect(polls).toBe(before);
    await h.advance(200);
    expect(polls).toBe(before + 1);

    await h.advance(10_000);
    h.last().open();
    const settled = polls;
    expect(h.client.status()).toBe("open");
    await h.advance(30_000);
    expect(polls).toBe(settled);
  });

  test("a poll still in flight when the socket flaps does not leave a second polling loop behind", async () => {
    const h = createFakeSocketHarness();
    const answers: (() => void)[] = [];
    const { subscriber } = recorder({
      poll: () => new Promise((resolve) => answers.push(() => resolve(5))),
    });
    h.client.subscribe("quote:q", subscriber);
    h.last().drop();
    await h.advance(1_000);
    h.last().drop();
    await h.advance(0);
    expect(answers).toHaveLength(1);
    // The socket works for a moment and dies twice: polling starts again while the first read hangs.
    await h.advance(2_000);
    h.last().open();
    h.last().drop();
    await h.advance(1_000);
    h.last().drop();
    await h.advance(0);
    expect(answers).toHaveLength(2);
    for (const answer of answers.slice()) answer();
    await h.advance(0);
    await h.advance(0);
    await h.advance(5_000);
    expect(answers).toHaveLength(3);
  });

  test("a refused channel reports once and is never subscribed again after a reconnect", async () => {
    const h = createFakeSocketHarness();
    const { log, subscriber } = recorder();
    h.client.subscribe("cart:user:9", subscriber);
    h.last().open();
    h.last().receive({ type: "error", code: "forbidden", channel: "cart:user:9" });
    expect(log.forbidden).toBe(1);
    h.last().drop();
    await h.advance(1_000);
    h.last().open();
    expect(h.last().sent).toEqual([]);
  });

  test("a channel the server could not open now is asked for again, waiting longer each time", async () => {
    const h = createFakeSocketHarness();
    const { log, subscriber } = recorder();
    h.client.subscribe("order:t", subscriber);
    h.last().open();
    const ask = { type: "subscribe", channel: "order:t" };
    const refuse = (code: "unavailable" | "too_many_subscriptions") =>
      h.last().receive({ type: "error", code, channel: "order:t" });
    refuse("unavailable");
    await h.advance(1_000);
    expect(h.last().sent).toEqual([ask, ask]);
    refuse("too_many_subscriptions");
    await h.advance(1_000);
    expect(h.last().sent).toHaveLength(2);
    await h.advance(1_000);
    expect(h.last().sent).toHaveLength(3);
    h.last().receive({ type: "subscribed", channel: "order:t", cursor: "1", resync: true });
    expect(log).toMatchObject({ resyncs: 1, forbidden: 0 });
    // Left while waiting: nobody asks any more.
    refuse("unavailable");
    h.client.subscribe("order:other", subscriber);
    const leave = h.client.subscribe("order:gone", subscriber);
    h.last().receive({ type: "error", code: "unavailable", channel: "order:gone" });
    leave();
    const before = h.last().sent.length;
    await h.advance(8_000);
    expect(h.last().sent.slice(before)).toEqual([{ ...ask, after: "1" }]);
  });
  test("a screen left before the server answered does not keep its place there", () => {
    const h = createFakeSocketHarness();
    const { subscriber } = recorder();
    h.client.subscribe("order:t", subscriber);
    h.last().open();
    h.client.subscribe("order:quick", subscriber)();
    expect(h.last().sent.slice(1)).toEqual([
      { type: "subscribe", channel: "order:quick" },
      { type: "unsubscribe", channel: "order:quick" },
    ]);
  });
  test("when access changes it comes back at once, and asks again for what was refused", async () => {
    const h = createFakeSocketHarness();
    const { log, subscriber } = recorder();
    h.client.subscribe("order:t", subscriber);
    h.last().open();
    h.last().receive({ type: "error", code: "forbidden", channel: "order:t" });
    expect(log.forbidden).toBe(1);
    h.last().drop(CloseCode.AccessChanged);
    await h.advance(0);
    expect(h.sockets).toHaveLength(2);
    h.last().open();
    expect(h.last().sent).toEqual([{ type: "subscribe", channel: "order:t" }]);
    h.last().receive({ type: "subscribed", channel: "order:t", cursor: "5", resync: true });
    expect(log).toMatchObject({ resyncs: 1, forbidden: 1 });
  });
  test("a silent socket (no heartbeat) is dropped and retried; a session that ended reconnects at once", async () => {
    const h = createFakeSocketHarness();
    h.client.subscribe("order:t", recorder().subscriber);
    h.last().open();
    await h.advance(40_001);
    expect(h.sockets[0]?.closedWith).toBe(4000);
    await h.advance(2_000);
    expect(h.sockets).toHaveLength(2);
    h.last().open();
    h.last().drop(4401);
    await h.advance(0);
    expect(h.sockets).toHaveLength(3);
  });

  test("the socket closes when the last subscriber leaves, and a subscriber joining a live channel gets its refetch", async () => {
    const h = createFakeSocketHarness();
    const first = recorder();
    const stop = h.client.subscribe("order:t", first.subscriber);
    h.last().open();
    h.last().receive({ type: "subscribed", channel: "order:t", cursor: "1", resync: true });
    const second = recorder();
    const stopSecond = h.client.subscribe("order:t", second.subscriber);
    await h.advance(0);
    expect(second.log.resyncs).toBe(1);
    stop();
    expect(h.last().closedWith).toBeNull();
    stopSecond();
    expect(h.last().closedWith).toBe(1000);
    expect(h.client.status()).toBe("idle");
  });

  test("a screen that joins while the socket is down reads its state once the channel resumes", async () => {
    const h = createFakeSocketHarness();
    const first = recorder();
    h.client.subscribe("order:t", first.subscriber);
    h.last().open();
    h.last().receive({ type: "subscribed", channel: "order:t", cursor: "10", resync: true });
    h.last().drop();
    const second = recorder();
    h.client.subscribe("order:t", second.subscriber);
    await h.advance(1_000);
    h.last().open();
    // Nothing was missed since the last id, which is only true for the screen that was already there.
    h.last().receive({ type: "subscribed", channel: "order:t", cursor: "10", resync: false });
    expect([first.log.resyncs, second.log.resyncs]).toEqual([1, 1]);
  });

  test("late rows sent again on every resume are heard once, however many the server may keep", async () => {
    const h = createFakeSocketHarness();
    const { log, subscriber } = recorder();
    h.client.subscribe("order:t", subscriber);
    const late = Array.from({ length: 200 }, (_, index) => String(index + 1));
    h.last().open();
    h.last().receive({ type: "subscribed", channel: "order:t", cursor: "500", resync: true });
    for (const id of late) h.last().receive(event(id));
    h.last().drop();
    await h.advance(1_000);
    h.last().open();
    h.last().receive({ type: "subscribed", channel: "order:t", cursor: "500", resync: false });
    for (const id of late) h.last().receive(event(id));
    expect(log.events).toEqual(late);
  });

  test("a screen whose handler throws does not take the event from the others, nor the reconnect from the page", async () => {
    const thrown: unknown[] = [];
    const timers: (() => void)[] = [];
    const sockets: FakeSocket[] = [];
    const client = createRealtimeClient({
      url: "wss://app.test/realtime",
      createSocket: () => {
        const socket = new FakeSocket();
        sockets.push(socket);
        return socket;
      },
      schedule: (run) => {
        timers.push(run);
        return () => void timers.splice(timers.indexOf(run) >>> 0, 1);
      },
    });
    const fail = () => {
      throw new Error("broken screen");
    };
    const { log, subscriber } = recorder();
    client.onStatus(fail);
    client.subscribe("order:t", { onEvent: fail, onResync: fail });
    client.subscribe("order:t", subscriber);
    sockets[0]?.open();
    sockets[0]?.receive({ type: "subscribed", channel: "order:t", cursor: "4", resync: true });
    sockets[0]?.receive(event("5"));
    expect(log).toMatchObject({ events: ["5"], resyncs: 1 });
    sockets[0]?.drop();
    for (const run of timers.splice(0))
      try {
        run();
      } catch (error) {
        thrown.push(error);
      }
    expect(sockets).toHaveLength(2);
    // Still an uncaught error for the page: nothing is swallowed.
    expect(thrown).toContainEqual(new Error("broken screen"));
    client.close();
  });

  test("two subscribers on one channel both hear every event", () => {
    const h = createFakeSocketHarness();
    const one = recorder();
    const two = recorder();
    h.client.subscribe("order:t", one.subscriber);
    h.client.subscribe("order:t", two.subscriber);
    h.last().open();
    h.last().receive(event("5"));
    expect([one.log.events, two.log.events]).toEqual([["5"], ["5"]]);
  });
});

describe("typed subscription and fake client", () => {
  const cart = defineChannelFormat<{ "cart.changed": { items: number } }>({
    kind: "cart",
    prefix: "cart:user:",
    key: "id",
    events: ["cart.changed"],
  });

  test("subscribeTo builds the name from the format and types each payload", () => {
    const fake = createFakeRealtimeClient();
    const seen: number[] = [];
    subscribeTo(fake, cart, 7, {
      on: { "cart.changed": (payload) => void seen.push(payload.items) },
    });
    fake.emit("cart:user:7", "cart.changed", { items: 3 });
    fake.emit("cart:user:7", "other.event", {});
    expect(seen).toEqual([3]);
  });

  test("the fake resyncs a new subscriber, forbids, and reports status", async () => {
    const fake = createFakeRealtimeClient();
    const { log, subscriber } = recorder();
    const stop = fake.subscribe("cart:user:7", subscriber);
    await Promise.resolve();
    expect(log.resyncs).toBe(1);
    expect(fake.status()).toBe("open");
    fake.forbid("cart:user:7");
    expect(log.forbidden).toBe(1);
    stop();
    expect(fake.status()).toBe("idle");
  });
});

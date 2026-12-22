// What a third attack on reliability found: each test here was a reproduced failure. A socket is never reopened in a busy loop, one
// gap is reported for a whole episode of reconnection, a stop cancels every wait and leaves nothing running, work at a stop and at
// the upkeep is bounded, a broken logger changes nothing, a lease is measured by the journal's clock, and a refresh that lost the
// race waits for the winner.
import { AsyncLocalStorage } from "node:async_hooks";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createSlack } from "./client.ts";
import { within } from "./deadline.ts";
import {
  createMemoryConnectionStore,
  createMemoryJournal,
  createMemoryStateStore,
} from "./memory.ts";
import type { Undelivered } from "./listener.ts";
import { createSocketRunner, type SocketRunner } from "./socket.ts";
import { createFakeSlack, createTestWorld, type FakeSlack } from "./testing.ts";
import { createTransport } from "./transport.ts";
import type { DeliveryJournal } from "./types.ts";

const tick = (ms = 0) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const everything = { kinds: ["public_channel", "private_channel", "im", "mpim"] } as const;

async function until(condition: () => boolean, ms = 3000) {
  const end = Date.now() + ms;
  while (!condition() && Date.now() < end) await tick(2);
}

const rejections: unknown[] = [];
const onRejection = (reason: unknown) => void rejections.push(reason);
beforeEach(() => {
  rejections.length = 0;
  process.on("unhandledRejection", onRejection);
});
afterEach(() => void process.off("unhandledRejection", onRejection));

/** Marks the async chain of the test that watches, so the timers of work that other tests left behind are not counted. */
const watcher = new AsyncLocalStorage<object>();

/** Every timer made while it runs and not yet cleared or fired: what a stop must leave empty. */
function watchTimers() {
  const token = {};
  watcher.enterWith(token);
  const live = new Set<unknown>();
  const real = { setTimeout, clearTimeout, setInterval, clearInterval };
  globalThis.setTimeout = ((
    handler: (...args: unknown[]) => void,
    ms?: number,
    ...rest: unknown[]
  ) => {
    const handle = real.setTimeout(
      (...args: unknown[]) => {
        live.delete(handle);
        handler(...args);
      },
      ms,
      ...rest,
    );
    if (watcher.getStore() === token) live.add(handle);
    return handle;
  }) as unknown as typeof setTimeout;
  globalThis.setInterval = ((
    handler: (...args: unknown[]) => void,
    ms?: number,
    ...rest: unknown[]
  ) => {
    const handle = real.setInterval(handler, ms, ...rest);
    if (watcher.getStore() === token) live.add(handle);
    return handle;
  }) as unknown as typeof setInterval;
  globalThis.clearTimeout = ((handle: never) => {
    live.delete(handle);
    real.clearTimeout(handle);
  }) as typeof clearTimeout;
  globalThis.clearInterval = ((handle: never) => {
    live.delete(handle);
    real.clearInterval(handle);
  }) as typeof clearInterval;
  return {
    live,
    restore() {
      Object.assign(globalThis, real);
    },
  };
}

const messageEvent = {
  type: "event_callback",
  api_app_id: "A1",
  team_id: "T1",
  event_id: "EvRestart",
  event_context: "c",
  event: {
    type: "message",
    channel: "CGEN1",
    channel_type: "channel",
    user: "UCAROL",
    text: "after a restart",
    ts: "1700000000.000900",
    event_ts: "1700000000.000900",
  },
};

const app = { appId: "A1", teamId: "T1", clientId: "c", clientSecret: "s", appToken: "xapp-1" };

/** A runner on the fake Slack whose waits are recorded, not waited: the clock of the fake moves by what would have been waited. */
function rig(extra: Record<string, unknown> = {}) {
  const fake = createFakeSlack({ apps: [app] });
  const delays: number[] = [];
  const gaps: { from: number | null; to: number }[] = [];
  const frames: number[] = [];
  let opened = 0;
  const transport = createTransport({
    fetch: fake.fetch,
    now: fake.now,
    sleep: async (ms) => {
      delays.push(ms);
      fake.advance(ms);
    },
  });
  const runner: SocketRunner = createSocketRunner({
    app,
    transport,
    random: () => 0,
    accept: async () => true,
    createSocket: (url: string) => (opened++, fake.createSocket(url)),
    onGap: (gap: { from: number | null; to: number }) => void gaps.push(gap),
    onFrame: (at: number) => void frames.push(at),
    watchdogIntervalMs: 5,
    maxBackoffMs: 1000,
    ...extra,
  } as Parameters<typeof createSocketRunner>[0]);
  /** Drops the connection and waits for the next one to say hello. */
  const flap = async () => {
    const before = opened;
    fake.dropConnections("A1");
    await until(() => opened === before + 1 && runner.status().state === "ready");
  };
  return { fake, runner, delays, gaps, frames, flap, opened: () => opened };
}

describe("a socket is never reopened in a busy loop", () => {
  test("every reopening waits longer than the one before, up to a ceiling, and a hello does not start the count over", async () => {
    const { runner, delays, flap } = rig();
    await runner.start();
    expect(delays).toEqual([]);
    for (let round = 0; round < 4; round++) await flap();
    // Half of the ceiling at the least (the jitter here is zero): 500, 1000, then 1000 is the ceiling.
    expect(delays).toEqual([250, 500, 500, 500]);
    await runner.stop();
  });

  test("the wait starts over only after a connection has stayed up for a while", async () => {
    // The watchdog is far off: what ends the count is the loss of a connection that had stayed up, not a timer.
    const { runner, fake, delays, flap } = rig({ watchdogIntervalMs: 60_000 });
    await runner.start();
    await flap();
    expect(delays).toEqual([250]);
    // This one stays up long enough: its loss is reopened at once, and the next one is made to wait again.
    fake.advance(10_000);
    await flap();
    expect(delays).toEqual([250]);
    await flap();
    expect(delays).toEqual([250, 250]);
    await runner.stop();
  });

  test("a renewal Slack asks for opens the replacement at once, once; asked again right away it waits", async () => {
    const { runner, fake, delays, opened } = rig({ watchdogIntervalMs: 60_000 });
    await runner.start();
    fake.advance(10_000);
    fake.disconnect("A1", "refresh_requested");
    await until(() => opened() === 2 && fake.socketCount("A1") === 1);
    expect(delays).toEqual([]);
    // The replacement is asked to be replaced at once: that is a repetition, not a normal renewal.
    fake.disconnect("A1", "refresh_requested");
    await until(() => opened() === 3 && fake.socketCount("A1") === 1);
    fake.disconnect("A1", "warning");
    await until(() => opened() === 4 && fake.socketCount("A1") === 1);
    expect(delays).toEqual([250, 500]);
    expect(runner.status()).toMatchObject({ state: "ready", connections: 1 });
    await runner.stop();
  });

  test("a replacement that waited does not open when the old connection is gone: the reconnection does", async () => {
    const fake = createFakeSlack({ apps: [app] });
    const gates: (() => void)[] = [];
    let opened = 0;
    const transport = createTransport({
      fetch: fake.fetch,
      now: fake.now,
      sleep: () => new Promise<void>((resolve) => gates.push(resolve)),
    });
    const runner = createSocketRunner({
      app,
      transport,
      random: () => 0,
      accept: async () => true,
      createSocket: (url: string) => (opened++, fake.createSocket(url)),
      watchdogIntervalMs: 60_000,
    });
    await runner.start();
    fake.advance(10_000);
    fake.disconnect("A1", "refresh_requested");
    await until(() => opened === 2 && fake.socketCount("A1") === 1);
    // Asked again at once: this one waits. Meanwhile the connection it would replace is lost, and that loss waits as well.
    fake.disconnect("A1", "refresh_requested");
    await until(() => gates.length === 1);
    fake.dropConnections("A1");
    await until(() => gates.length === 2);
    for (const open of gates.splice(0).reverse()) open();
    await until(() => runner.status().state === "ready");
    await tick(50);
    expect(opened).toBe(3);
    expect(fake.socketCount("A1")).toBe(1);
    await runner.stop();
  });

  test("a wait that Slack asked for is kept, whatever the backoff would have been", async () => {
    const { runner, fake, delays } = rig();
    fake.refuseConnections("ratelimited", { retryAfterSeconds: 90, times: 1 });
    await runner.start();
    await until(() => runner.status().state === "ready");
    expect(delays.some((ms) => ms >= 90_000)).toBe(true);
    await runner.stop();
  });

  test("one gap is reported for a whole episode of reconnection, when a connection has stayed up", async () => {
    const { runner, fake, gaps, flap } = rig();
    await runner.start();
    // The hole begins at the last frame that came, not when the connection began.
    fake.advance(1000);
    fake.ping("A1");
    await tick(10);
    const lost = fake.now();
    for (let round = 0; round < 3; round++) await flap();
    await tick(30);
    expect(gaps).toEqual([]);
    fake.advance(10_000);
    await until(() => gaps.length === 1);
    await tick(30);
    expect(gaps).toHaveLength(1);
    expect(gaps[0]?.from).toBe(lost);
    // A later loss is another episode.
    await flap();
    fake.advance(10_000);
    await until(() => gaps.length === 2);
    await runner.stop();
  });

  test("the first connection of an app with no earlier record writes its frames at once, so a process that dies in its first seconds leaves a time", async () => {
    const { runner, frames } = rig({ stableAfterMs: 60_000 });
    await runner.start();
    expect(frames).toHaveLength(1);
    await runner.stop();
  });

  test("a stop in the middle of an episode writes where its hole begins, not the frames of connections that kept dropping", async () => {
    const { runner, fake, frames, flap } = rig();
    await runner.start();
    const begins = fake.now();
    // It stayed up, then it was lost and kept dropping: the frames of the connections of this episode are never written.
    fake.advance(40_000);
    await flap();
    await flap();
    await runner.stop();
    // The start wrote its first frame; nothing after it moved the written time but the stop, which wrote where the hole begins.
    expect(frames.length).toBeGreaterThan(0);
    expect(new Set(frames)).toEqual(new Set([begins]));
  });
});

describe("a stop leaves nothing waiting", () => {
  test("a wait before the next try, a hello that never comes and the upkeep timers are all cancelled", async () => {
    const watched = watchTimers();
    try {
      // The waits are real here (the default sleep), and so long that the process would be held for a minute.
      const fake = createFakeSlack({ apps: [app] });
      const transport = createTransport({ fetch: fake.fetch, now: fake.now });
      fake.refuseConnections("some_new_error");
      const waiting = createSocketRunner({
        app,
        transport,
        random: () => 1,
        baseBackoffMs: 60_000,
        maxBackoffMs: 60_000,
        accept: async () => true,
        createSocket: (url: string) => fake.createSocket(url),
      });
      await waiting.start();
      await tick(20);
      await waiting.stop();
      // Slack asks to wait: the wait is inside the transport, and a stop cancels that one as well.
      fake.refuseConnections("ratelimited", { retryAfterSeconds: 20 });
      const limited = createSocketRunner({
        app,
        transport,
        accept: async () => true,
        createSocket: (url: string) => fake.createSocket(url),
      });
      const limitedStart = limited.start();
      await tick(20);
      await limited.stop();
      await limitedStart;
      fake.refuseConnections(null);
      // A socket that says nothing, and does not even report its own close when it is closed.
      const mute = createSocketRunner({
        app,
        transport: createTransport({ fetch: fake.fetch, now: fake.now }),
        accept: async () => true,
        createSocket: (url: string) => {
          fake.createSocket(url);
          return { send() {}, close() {}, addEventListener() {} };
        },
        helloTimeoutMs: 60_000,
        watchdogIntervalMs: 60_000,
      });
      const starting = mute.start();
      await tick(20);
      await mute.stop();
      await starting;
      await until(() => watched.live.size === 0, 150);
      expect([...watched.live]).toEqual([]);
    } finally {
      watched.restore();
    }
  });

  test("a listening that is stopped leaves no timer, and a start after a stop leaves one loop", async () => {
    const watched = watchTimers();
    try {
      const world = await createTestWorld({
        listen: { maintainEveryMs: 50, onGap: () => undefined },
      });
      await world.connect({ appId: "A1", userId: "UALICE", ownerId: "o", hears: everything });
      // A callback of the project that was called (the gap of a drop) leaves no timer behind either.
      world.fake.dropConnections("A1");
      await until(() => world.listening.status().A1?.connections === 1);
      world.fake.say({ channel: "CGEN1", user: "UCAROL", text: "hello" });
      await world.settle();
      await world.stop();
      await until(() => watched.live.size === 0, 150);
      expect([...watched.live]).toEqual([]);
      // Starting it again twice makes the two upkeep timers of one loop, not four.
      expect(await world.slack.listener.accept("A1", messageEvent)).toBe(false);
      await world.slack.listener.start();
      await world.slack.listener.start();
      expect(watched.live.size).toBe(2);
      expect(await world.slack.listener.accept("A1", messageEvent)).toBe(true);
      await world.slack.listener.drain(50);
      expect([...watched.live]).toEqual([]);
      // The second run is the test's own: it is ended here so that no upkeep timer reaches the tests after it.
      await world.stop();
    } finally {
      watched.restore();
    }
  });

  test("a stop while handlers that never end hold every place leaves no timer", async () => {
    const watched = watchTimers();
    try {
      const failed: string[] = [];
      const world = await createTestWorld({
        listen: {
          concurrency: 1,
          handlerTimeoutMs: 300,
          handlerAbortGraceMs: 5,
          deliveryAttempts: 1,
          maintainEveryMs: 0,
          onMessage: () => new Promise<void>(() => undefined),
          onDeliveryFailed: (id) => void failed.push(id),
        },
      });
      await world.connect({ appId: "A1", userId: "UALICE", ownerId: "o", hears: everything });
      world.fake.say({ channel: "CGEN1", user: "UCAROL", text: "never ends" });
      world.fake.say({ channel: "CGEN1", user: "UCAROL", text: "behind it" });
      await until(() => failed.length === 1);
      // The one place is held for good and a message waits behind it: the deadline of that wait is running.
      await world.listening.stop({ timeoutMs: 20 });
      await until(() => watched.live.size === 0, 150);
      expect([...watched.live]).toEqual([]);
    } finally {
      watched.restore();
    }
  });

  test("a stop while a handler is still within its deadline takes the deadline's timer away", async () => {
    const watched = watchTimers();
    try {
      const world = await createTestWorld({
        listen: {
          maintainEveryMs: 0,
          onMessage: () => new Promise<void>(() => undefined),
        },
      });
      await world.connect({ appId: "A1", userId: "UALICE", ownerId: "o", hears: everything });
      world.fake.say({ channel: "CGEN1", user: "UCAROL", text: "still running" });
      await tick(30);
      await world.listening.stop({ timeoutMs: 20 });
      await until(() => watched.live.size === 0, 150);
      expect([...watched.live]).toEqual([]);
    } finally {
      watched.restore();
    }
  });

  test("a gap the project never answers leaves no deadline timer after the stop", async () => {
    const watched = watchTimers();
    try {
      let asked = 0;
      const world = await createTestWorld({
        listen: {
          maintainEveryMs: 0,
          onGap: () => {
            asked += 1;
            return new Promise<void>(() => undefined);
          },
        },
      });
      await world.connect({ appId: "A1", userId: "UALICE", ownerId: "o", hears: everything });
      world.fake.dropConnections("A1");
      await until(() => asked > 0);
      await world.listening.stop({ timeoutMs: 20 });
      await until(() => watched.live.size === 0, 150);
      expect([...watched.live]).toEqual([]);
    } finally {
      watched.restore();
    }
  });

  test("a deadline whose stop signal is already aborted fails without starting the work or setting a timer", async () => {
    const watched = watchTimers();
    try {
      let started = false;
      await expect(
        within(
          async () => void (started = true),
          60_000,
          "late",
          "unavailable",
          AbortSignal.abort(),
        ),
      ).rejects.toThrow();
      expect(started).toBe(false);
      expect([...watched.live]).toEqual([]);
    } finally {
      watched.restore();
    }
  });

  test("a call to Slack or to the project that never answers leaves no timer after the stop, and the process can exit", async () => {
    const watched = watchTimers();
    try {
      let fake: FakeSlack | undefined;
      let hang = false;
      const world = await createTestWorld({
        onFake: (created) => void (fake = created),
        slackOptions: {
          timeoutMs: 4000,
          projectTimeoutMs: 6000,
          fetch: (url, init) =>
            hang && url.includes("conversations.members")
              ? new Promise<Response>(() => undefined)
              : (fake as FakeSlack).fetch(url, init),
        },
        listen: {
          maintainEveryMs: 0,
          dedupe: {
            claim: () => (hang ? new Promise<boolean>(() => undefined) : Promise.resolve(true)),
            release: async () => undefined,
          },
        },
      });
      await world.connect({ appId: "A1", userId: "UALICE", ownerId: "o", hears: everything });
      hang = true;
      // One message waits on Slack (who is in the conversation), another on the dedupe store.
      world.fake.say({ channel: "GPRIV1", user: "UCAROL", text: "waits on slack" });
      world.fake.say({ channel: "CGEN1", user: "UCAROL", text: "waits on the store" });
      await tick(50);
      await world.listening.stop({ timeoutMs: 20 });
      await until(() => watched.live.size === 0, 150);
      expect([...watched.live]).toEqual([]);
      expect(rejections).toEqual([]);
    } finally {
      watched.restore();
    }
  });

  test("a stop is the end of a call's retries: no new attempt, and the wait before it ends", async () => {
    const watched = watchTimers();
    try {
      const end = new AbortController();
      let attempts = 0;
      const transport = createTransport({
        fetch: async () => {
          attempts += 1;
          return new Response("{}", { status: 500 });
        },
        stop: () => end.signal,
        maxAttempts: 5,
      });
      const call = transport
        .call({ method: "conversations.history", token: "x", access: "read", limiterKey: "k" })
        .then(
          () => null,
          (error: unknown) => error,
        );
      await until(() => attempts === 1);
      end.abort();
      expect(await call).not.toBeNull();
      await tick(450);
      expect(attempts).toBe(1);
      expect([...watched.live]).toEqual([]);
    } finally {
      watched.restore();
    }
  });

  test("after the stop nothing is told to the project and nothing is written to the journal", async () => {
    const inner = createMemoryJournal();
    const writes: string[] = [];
    const journal = Object.fromEntries(
      Object.entries(inner).map(([name, method]) => [
        name,
        (...args: unknown[]) => {
          writes.push(name);
          return (method as (...args: unknown[]) => unknown)(...args);
        },
      ]),
    ) as unknown as DeliveryJournal;
    const told: string[] = [];
    let finish: () => void = () => undefined;
    const world = await createTestWorld({
      slackOptions: { journal },
      listen: {
        maintainEveryMs: 0,
        callbackTimeoutMs: 200,
        onMessage: () => new Promise<void>((resolve) => void (finish = resolve)),
        onConnectionLost: (connection) => {
          told.push(connection.id);
          return new Promise<void>(() => undefined);
        },
        onUndelivered: (notice) => void told.push(notice.reason),
      },
    });
    const alice = await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "o",
      hears: everything,
    });
    const session = await world.slack.session(alice.id, "o");
    world.fake.say({ channel: "CGEN1", user: "UCAROL", text: "in hand" });
    await until(() => inner.entries().length === 1);
    await world.listening.stop({ timeoutMs: 20 });
    const written = writes.length;
    // The handler that was left running ends now, and a token that dies now is found by the next call of a person.
    finish();
    world.fake.revokeTokensSilently("A1", "UALICE");
    await expect(session.person("UBOB")).rejects.toThrow();
    await tick(300);
    expect(writes).toHaveLength(written);
    expect(told).toEqual([]);
  });

  test("what the project calls through the public API works after a stop, and a new listen delivers again", async () => {
    const world = await createTestWorld({ listen: { maintainEveryMs: 0 } });
    const alice = await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "o",
      hears: everything,
    });
    await world.listening.stop({ timeoutMs: 20 });
    expect((await world.slack.connections.get(alice.id, "o")).id).toBe(alice.id);
    const session = await world.slack.session(alice.id, "o");
    await session.send({ channel: "CGEN1", text: "after the stop" });
    const heard: string[] = [];
    const again = await world.slack.listen({
      createSocket: (url) => world.fake.createSocket(url),
      stableAfterMs: 0,
      random: () => 0,
      maintainEveryMs: 0,
      onMessage: async (message) => void heard.push(message.message?.text ?? ""),
    });
    world.fake.say({ channel: "CGEN1", user: "UCAROL", text: "heard again" });
    await until(() => heard.length === 1);
    expect(heard).toEqual(["heard again"]);
    await again.stop({ timeoutMs: 500 });
  });

  test("a start after a stop works again, and the journal answers again", async () => {
    const inner = createMemoryJournal();
    let recorded = 0;
    const journal: DeliveryJournal = {
      ...inner,
      record: (entry, leaseMs) => (recorded++, inner.record(entry, leaseMs)),
    };
    const world = await createTestWorld({
      slackOptions: { journal },
      listen: { maintainEveryMs: 0 },
    });
    await world.connect({ appId: "A1", userId: "UALICE", ownerId: "o", hears: everything });
    await world.listening.stop({ timeoutMs: 20 });
    await world.slack.listener.start();
    expect(await world.slack.listener.accept("A1", messageEvent)).toBe(true);
    expect(recorded).toBe(1);
    await world.stop();
  });

  test("a start after a stop does not wake the loop of the run that was stopped", async () => {
    const fake = createFakeSlack({ apps: [app] });
    fake.refuseConnections("some_new_error");
    const gates: (() => void)[] = [];
    const transport = createTransport({
      fetch: fake.fetch,
      now: fake.now,
      sleep: () => new Promise<void>((resolve) => gates.push(resolve)),
    });
    const runner = createSocketRunner({
      app,
      transport,
      random: () => 0,
      accept: async () => true,
      createSocket: (url: string) => fake.createSocket(url),
    });
    const opens = () =>
      fake.calls().filter((call) => call.method === "apps.connections.open").length;
    await runner.start();
    await runner.stop();
    await runner.start();
    expect(opens()).toBe(2);
    // Both runs waited for their next try. Only the second one may make it.
    for (const open of gates.splice(0)) open();
    await until(() => opens() > 2);
    await tick(50);
    expect(opens()).toBe(3);
    await runner.stop();
  });
});

describe("what the stop and the upkeep do is bounded", () => {
  test("a call to Slack that never answers ends with the stop", async () => {
    const hanging = createTransport({
      fetch: (_url, init) =>
        new Promise<Response>((_, reject) =>
          init.signal?.addEventListener("abort", () => reject(new Error("aborted"))),
        ),
    });
    const runner = createSocketRunner({
      app,
      transport: hanging,
      accept: async () => true,
      createSocket: () => ({ send() {}, close() {}, addEventListener() {} }),
    });
    const starting = runner.start();
    await tick(20);
    await runner.stop();
    expect(await Promise.race([starting.then(() => "ended"), tick(1500).then(() => "hung")])).toBe(
      "ended",
    );
  });

  test("a journal that hangs holds the stop no longer than its deadline, settles a few at a time and is given back", async () => {
    const inner = createMemoryJournal();
    let hang = false;
    let settles = 0;
    let released: string | null = null;
    const journal: DeliveryJournal = {
      ...inner,
      settle: (id) => {
        settles += 1;
        return hang ? new Promise<void>(() => undefined) : inner.settle(id);
      },
      release: async (instance) => {
        released = instance;
        return inner.release(instance);
      },
    };
    const world = await createTestWorld({
      slackOptions: { journal, projectTimeoutMs: 500 },
      listen: { maintainEveryMs: 0, concurrency: 16 },
    });
    await world.connect({ appId: "A1", userId: "UALICE", ownerId: "o", hears: everything });
    hang = true;
    for (let index = 0; index < 64; index++)
      world.fake.say({ channel: "CGEN1", user: "UCAROL", text: `m${index}` });
    await until(() => world.delivered.length === 64);
    // Every settlement gave up at its own deadline: 64 entries wait to be tried again.
    await tick(800);
    const before = settles;
    const started = Date.now();
    await world.listening.stop({ timeoutMs: 100 });
    expect(Date.now() - started).toBeLessThan(350);
    expect(released).not.toBeNull();
    // A few at a time, and none begun after the deadline.
    await tick(1200);
    expect(settles - before).toBeLessThanOrEqual(16);
  });

  test("the journal is given back even when the deadline of the stop was reached before anything could be settled", async () => {
    const inner = createMemoryJournal();
    let released = 0;
    const journal: DeliveryJournal = {
      ...inner,
      settle: () => new Promise<void>(() => undefined),
      release: async (instance) => {
        released += 1;
        return inner.release(instance);
      },
    };
    const world = await createTestWorld({
      slackOptions: { journal, projectTimeoutMs: 100 },
      listen: { maintainEveryMs: 0 },
    });
    await world.connect({ appId: "A1", userId: "UALICE", ownerId: "o", hears: everything });
    world.fake.say({ channel: "CGEN1", user: "UCAROL", text: "one" });
    await until(() => world.delivered.length === 1);
    await world.listening.stop({ timeoutMs: 1 });
    expect(released).toBe(1);
  });

  test("the upkeep tells what a dead process left a few at a time, and a stop that comes meanwhile gives the rest back", async () => {
    const journal = createMemoryJournal();
    let asking = 0;
    let most = 0;
    const told: string[] = [];
    const world = await createTestWorld({
      slackOptions: { journal },
      listen: {
        maintainEveryMs: 0,
        concurrency: 4,
        onUndelivered: async (item: Undelivered) => {
          asking += 1;
          most = Math.max(most, asking);
          await tick(20);
          told.push(item.identity?.ts ?? "");
          asking -= 1;
        },
      },
    });
    const alice = await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "o",
      hears: everything,
    });
    for (let index = 0; index < 20; index++)
      await journal.record(
        {
          id: `gone|${index}`,
          appId: "A1",
          teamId: "T1",
          channelId: "CGEN1",
          ts: `1700000000.${String(index).padStart(6, "0")}`,
          eventId: null,
          change: "created",
          kind: "public_channel",
          connectionIds: [alice.id],
          instance: "gone",
        },
        0,
      );
    const upkeep = world.slack.listener.maintain();
    await until(() => told.length >= 4);
    await world.listening.stop({ timeoutMs: 1000 });
    await upkeep;
    expect(most).toBeGreaterThan(1);
    expect(most).toBeLessThanOrEqual(4);
    // What was not told when the stop came is not held by the process that stopped.
    expect(told.length).toBeLessThan(20);
    const left = journal.entries().length;
    expect(left).toBe(20 - told.length);
    expect(await journal.claimExpired("another", 30_000, 100)).toHaveLength(left);
  });

  test("a listener started again after a stop does not hold on to what it gave back", async () => {
    const journal = createMemoryJournal();
    const told: Undelivered[] = [];
    const world = await createTestWorld({
      slackOptions: { journal },
      listen: {
        concurrency: 1,
        handlerTimeoutMs: 60_000,
        maintainEveryMs: 0,
        onMessage: () => new Promise<void>(() => undefined),
        onUndelivered: (item) => void told.push(item),
      },
    });
    await world.connect({ appId: "A1", userId: "UALICE", ownerId: "o", hears: everything });
    world.fake.say({ channel: "CGEN1", user: "UCAROL", text: "running" });
    world.fake.say({ channel: "CGEN1", user: "UCAROL", text: "queued" });
    await until(() => journal.entries().length === 2);
    await world.listening.stop({ timeoutMs: 20 });
    expect(journal.entries()).toHaveLength(2);
    await world.slack.listener.start();
    // Both were given back: the upkeep of the same process takes them over and tells the project, instead of skipping them.
    expect(told.filter((item) => item.reason === "recovered")).toHaveLength(2);
    await world.slack.listener.drain(20);
  });

  test("what a claim that answers after the stop took is given back", async () => {
    const inner = createMemoryJournal();
    let answer: () => void = () => undefined;
    let claiming = false;
    const journal: DeliveryJournal = {
      ...inner,
      claimExpired: (instance, leaseMs, limit) => {
        claiming = true;
        return new Promise((resolve) => {
          answer = () => resolve(inner.claimExpired(instance, leaseMs, limit));
        });
      },
    };
    const world = await createTestWorld({
      slackOptions: { journal, projectTimeoutMs: 5000 },
      listen: { maintainEveryMs: 0 },
    });
    const alice = await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "o",
      hears: everything,
    });
    await until(() => claiming);
    for (let index = 0; index < 3; index++)
      await inner.record(
        {
          id: `gone|${index}`,
          appId: "A1",
          teamId: "T1",
          channelId: "CGEN1",
          ts: `1700000000.00000${index}`,
          eventId: null,
          change: "created",
          kind: "public_channel",
          connectionIds: [alice.id],
          instance: "gone",
        },
        0,
      );
    await world.listening.stop({ timeoutMs: 20 });
    answer();
    await tick(50);
    // The claim landed after the stop gave back what this process held: the entries it took are given back too.
    expect(await inner.claimExpired("another", 30_000, 100)).toHaveLength(3);
  });

  test("listening does not wait for the recovery of what a dead process left, and a recovered entry is told, never delivered", async () => {
    const inner = createMemoryJournal();
    // A journal whose record of the last frame never answers does not hold the start either.
    const journal: DeliveryJournal = {
      ...inner,
      lastFrame: () => new Promise<number | null>(() => undefined),
    };
    const fake = createFakeSlack({ apps: [{ ...app, teamId: "T1" }] });
    await journal.record(
      {
        id: "gone|1",
        appId: "A1",
        teamId: "T1",
        channelId: "CGEN1",
        ts: "1700000000.000100",
        eventId: null,
        change: "created",
        kind: "public_channel",
        connectionIds: ["A1:T1:UALICE"],
        instance: "gone",
      },
      0,
    );
    const store = createMemoryConnectionStore();
    await store.put(
      {
        id: "A1:T1:UALICE",
        appId: "A1",
        teamId: "T1",
        slackUserId: "UALICE",
        ownerId: "o",
        status: "active",
        scopes: ["channels:history", "channels:read"],
        listening: { kinds: ["public_channel"] },
        createdAt: 0,
        version: 1,
      },
      null,
    );
    const slack = createSlack({
      apps: [app],
      store,
      states: createMemoryStateStore(),
      journal,
      projectTimeoutMs: 100,
      fetch: fake.fetch,
      now: fake.now,
    });
    let asked = 0;
    let delivered = 0;
    const started = Date.now();
    const listening = await slack.listen({
      createSocket: (url) => fake.createSocket(url),
      maintainEveryMs: 0,
      callbackTimeoutMs: 5000,
      onMessage: () => void (delivered += 1),
      onUndelivered: () => {
        asked += 1;
        return new Promise<void>(() => undefined);
      },
    });
    expect(Date.now() - started).toBeLessThan(2000);
    expect(listening.status().A1?.state).toBe("ready");
    await until(() => asked === 1);
    expect(asked).toBe(1);
    expect(delivered).toBe(0);
    await listening.stop({ timeoutMs: 20 });
  });
});

describe("a logger that fails changes nothing", () => {
  test("a message is delivered, and what the store lost after the acknowledgement is told, whatever the logger does", async () => {
    for (const style of ["throws", "rejects"] as const) {
      const base = createMemoryConnectionStore();
      let broken = false;
      let reads = 0;
      const store = {
        ...base,
        listByTeam: async (appId: string, teamId: string) => {
          reads += 1;
          if (broken && reads > 1) throw new Error("database down");
          return base.listByTeam(appId, teamId);
        },
      };
      const told: Undelivered[] = [];
      let delivered = 0;
      let logged = 0;
      const world = await createTestWorld({
        slackOptions: {
          store,
          log: (): void => {
            logged += 1;
            if (style === "throws") throw new Error("sink broke");
            return Promise.reject(new Error("sink broke")) as unknown as void;
          },
        },
        listen: {
          onMessage: () => void (delivered += 1),
          onUndelivered: (item) => void told.push(item),
          maintainEveryMs: 0,
        },
      });
      await world.connect({ appId: "A1", userId: "UALICE", ownerId: "o", hears: everything });
      world.fake.say({ channel: "CGEN1", user: "UCAROL", text: "fine" });
      await until(() => delivered === 1);
      expect(delivered).toBe(1);
      broken = true;
      reads = 0;
      world.fake.say({ channel: "CGEN1", user: "UCAROL", text: "the database went down" });
      await until(() => told.length === 1);
      await world.settle();
      expect(told).toHaveLength(1);
      expect(world.fake.unacked()).toEqual([]);
      expect(logged).toBeGreaterThan(0);
      await world.stop();
    }
    expect(rejections).toEqual([]);
  });

  test("a socket whose logger throws still reconnects", async () => {
    const fake = createFakeSlack({ apps: [app] });
    fake.refuseConnections("some_new_error", { times: 1 });
    const transport = createTransport({
      fetch: fake.fetch,
      now: fake.now,
      sleep: async () => undefined,
    });
    const runner = createSocketRunner({
      app,
      transport,
      random: () => 0,
      accept: async () => true,
      createSocket: (url: string) => fake.createSocket(url),
      log: () => {
        throw new Error("sink broke");
      },
    });
    await runner.start();
    await until(() => runner.status().state === "ready");
    expect(runner.status()).toMatchObject({ state: "ready", connections: 1 });
    await runner.stop();
    expect(rejections).toEqual([]);
  });
});

describe("handlers that never end", () => {
  test("what waits behind them is given back once, after a deadline, and the project is told which handlers hold the places", async () => {
    const journal = createMemoryJournal();
    const told: Undelivered[] = [];
    let started = 0;
    const world = await createTestWorld({
      slackOptions: { journal },
      listen: {
        concurrency: 2,
        handlerTimeoutMs: 30,
        handlerAbortGraceMs: 30,
        deliveryAttempts: 1,
        maintainEveryMs: 0,
        onMessage: () => {
          started += 1;
          return new Promise<void>(() => undefined);
        },
        onUndelivered: (item) => void told.push(item),
      },
    });
    await world.connect({ appId: "A1", userId: "UALICE", ownerId: "o", hears: everything });
    for (let index = 0; index < 5; index++)
      world.fake.say({ channel: "CGEN1", user: "UCAROL", text: `m${index}` });
    await until(() => told.filter((item) => item.reason === "handlers_stuck").length === 3);
    await world.settle();
    expect(started).toBe(2);
    expect(told.filter((item) => item.reason === "handlers_stuck")).toHaveLength(3);
    expect(world.logs.filter((entry) => entry.event === "handlers_stuck")).toHaveLength(1);
    // The two that were running were given up and told as errors; nothing is left that nobody owns or has heard of.
    expect(journal.entries()).toEqual([]);
    // Still the same episode when more come: they go back too, and the project is not told the episode began again.
    for (let index = 0; index < 2; index++)
      world.fake.say({ channel: "CGEN1", user: "UCAROL", text: `later${index}` });
    await until(() => told.filter((item) => item.reason === "handlers_stuck").length === 5);
    await world.settle();
    expect(world.logs.filter((entry) => entry.event === "handlers_stuck")).toHaveLength(1);
    expect(journal.entries()).toEqual([]);
    await world.stop();
  });
});

describe("what could not be told is not forgotten", () => {
  test("a message given back for want of a place, that the project could not take, is taken over later like any other", async () => {
    let taking = false;
    let asked = 0;
    const told: Undelivered[] = [];
    const world = await createTestWorld({
      listen: {
        concurrency: 1,
        handlerTimeoutMs: 30,
        handlerAbortGraceMs: 30,
        deliveryAttempts: 1,
        maintainEveryMs: 0,
        onMessage: () => new Promise<void>(() => undefined),
        onUndelivered: (item) => {
          asked += 1;
          if (!taking) throw new Error("not yet");
          told.push(item);
        },
      },
    });
    await world.connect({ appId: "A1", userId: "UALICE", ownerId: "o", hears: everything });
    world.fake.say({ channel: "CGEN1", user: "UCAROL", text: "never ends" });
    world.fake.say({ channel: "CGEN1", user: "UCAROL", text: "behind it" });
    await until(() => asked >= 2);
    await world.settle();
    taking = true;
    // Both were left in the journal: once their leases end the upkeep takes them over, and the project is told.
    world.fake.advance(31_000);
    expect(await world.slack.listener.maintain()).toEqual({ recovered: 2 });
    expect(told.map((item) => item.reason)).toEqual(["recovered", "recovered"]);
    await world.stop();
  });
});

describe("a lease is measured by the journal's clock", () => {
  test("every call to the journal asks for the lease that was configured, never for a time", async () => {
    const inner = createMemoryJournal();
    const asked = { record: new Set<number>(), renew: new Set<number>(), claim: new Set<number>() };
    const journal: DeliveryJournal = {
      ...inner,
      record: (entry, leaseMs) => (asked.record.add(leaseMs), inner.record(entry, leaseMs)),
      renew: (instance, ids, leaseMs) => (
        asked.renew.add(leaseMs),
        inner.renew(instance, ids, leaseMs)
      ),
      claimExpired: (instance, leaseMs, limit) => (
        asked.claim.add(leaseMs),
        inner.claimExpired(instance, leaseMs, limit)
      ),
    };
    const world = await createTestWorld({
      slackOptions: { journal },
      listen: {
        journalLeaseMs: 12_345,
        maintainEveryMs: 0,
        handlerTimeoutMs: 60_000,
        onMessage: () => new Promise<void>(() => undefined),
      },
    });
    await world.connect({ appId: "A1", userId: "UALICE", ownerId: "o", hears: everything });
    world.fake.say({ channel: "CGEN1", user: "UCAROL", text: "in hand" });
    await until(() => inner.entries().length === 1);
    await world.slack.listener.maintain();
    expect(asked.record).toEqual(new Set([12_345]));
    expect(asked.renew).toEqual(new Set([12_345]));
    expect(asked.claim).toEqual(new Set([12_345]));
    await world.listening.stop({ timeoutMs: 20 });
  });

  test("a process whose clock runs ahead takes nothing from a process that is alive", async () => {
    const fake = createFakeSlack({ apps: [app] });
    fake.addUser({ id: "UALICE", teamId: "T1" });
    fake.addUser({ id: "UCAROL", teamId: "T1" });
    fake.addConversation({
      id: "CGEN1",
      teamId: "T1",
      kind: "public_channel",
      name: "general",
      members: ["UALICE", "UCAROL"],
    });
    const store = createMemoryConnectionStore();
    await store.put(
      {
        id: "A1:T1:UALICE",
        appId: "A1",
        teamId: "T1",
        slackUserId: "UALICE",
        ownerId: "o",
        status: "active",
        scopes: ["channels:history", "channels:read"],
        listening: { kinds: ["public_channel"] },
        createdAt: 0,
        version: 1,
      },
      null,
    );
    await store.saveCredentials("A1:T1:UALICE", { userToken: "xoxp-1", version: 1 }, null);
    const journal = createMemoryJournal({ now: fake.now });
    const process = (now: () => number) =>
      createSlack({
        apps: [app],
        store,
        states: createMemoryStateStore(),
        journal,
        fetch: fake.fetch,
        now,
        sleep: async () => undefined,
      });
    const first = process(fake.now);
    const second = process(() => fake.now() + 3_600_000);
    const notices: Undelivered[] = [];
    const firstListening = await first.listen({
      socket: false,
      maintainEveryMs: 0,
      handlerTimeoutMs: 60_000,
      onMessage: () => new Promise<void>(() => undefined),
    });
    const secondListening = await second.listen({
      socket: false,
      maintainEveryMs: 0,
      onMessage: async () => undefined,
      onUndelivered: (item) => void notices.push(item),
    });
    expect(
      await first.listener.accept("A1", {
        type: "event_callback",
        api_app_id: "A1",
        team_id: "T1",
        event_id: "Ev1",
        event_context: "c1",
        event: {
          type: "message",
          channel: "CGEN1",
          channel_type: "channel",
          user: "UCAROL",
          text: "in hand",
          ts: "1700000000.000100",
          event_ts: "1700000000.000100",
        },
      }),
    ).toBe(true);
    await until(() => journal.entries().length === 1);
    expect(await second.listener.maintain()).toEqual({ recovered: 0 });
    expect(notices).toEqual([]);
    // The journal's own clock decides when the lease ends.
    fake.advance(31_000);
    expect(await second.listener.maintain()).toEqual({ recovered: 1 });
    await firstListening.stop({ timeoutMs: 20 });
    await secondListening.stop({ timeoutMs: 20 });
  });
});

describe("a refresh that lost the race waits for the winner", () => {
  test("a winner that writes late is waited for even when the sleep is instant, and nobody is told to connect again", async () => {
    const fake = createFakeSlack({ apps: [{ ...app, rotation: true }] });
    fake.addUser({ id: "UALICE", teamId: "T1" });
    fake.addConversation({
      id: "CPUB",
      teamId: "T1",
      kind: "public_channel",
      name: "pub",
      members: ["UALICE"],
    });
    const store = createMemoryConnectionStore();
    // The winner saves its tokens a moment after the loser was refused.
    let reads = 0;
    const slow = {
      ...store,
      loadCredentials: (id: string) => (reads++, store.loadCredentials(id)),
      saveCredentials: async (...args: Parameters<typeof store.saveCredentials>) => {
        if (args[2] !== null) await tick(400);
        return store.saveCredentials(...args);
      },
    };
    const make = () =>
      createSlack({
        apps: [{ ...app, rotation: true } as typeof app],
        store: slow,
        states: createMemoryStateStore(),
        fetch: fake.fetch,
        now: fake.now,
        sleep: async (ms) => void fake.advance(ms),
      });
    const [one, two] = [make(), make()];
    const { state } = await one.oauth.authorizeUrl({
      appId: "A1",
      ownerId: "o",
      capabilities: ["public_channels"],
      redirectUri: "https://x.test/cb",
    });
    const approved = fake.approve({
      appId: "A1",
      userId: "UALICE",
      scopes: ["channels:history", "channels:read"],
    });
    if ("error" in approved) throw new Error(approved.error);
    const { connection } = await one.oauth.complete({
      appId: "A1",
      code: approved.code,
      state,
      ownerId: "o",
      redirectUri: "https://x.test/cb",
      capabilities: ["public_channels"],
    });
    await one.connections.setListening(connection.id, "o", { kinds: ["public_channel"] });
    fake.advance(13 * 3_600_000);
    const read = async (slack: typeof one) =>
      (await slack.session(connection.id, "o")).read("CPUB").then(
        () => "ok",
        (error: { kind: string }) => error.kind,
      );
    expect(await Promise.all([read(one), read(two)])).toEqual(["ok", "ok"]);
    expect((await store.get(connection.id))?.status).toBe("active");
    // Waited in real time, not by reading the store in a tight loop while an instant sleep passed the time.
    expect(reads).toBeLessThan(40);
  });

  test("a failure that is not a refusal does not wait for a winner and does not need the person again", async () => {
    const world = await createTestWorld({
      rotation: true,
      slackOptions: { refreshWaitMs: 60_000 },
    });
    const alice = await world.connect({ appId: "A1", userId: "UALICE", ownerId: "o" });
    const session = await world.slack.session(alice.id, "o");
    world.fake.failNext({ method: "oauth.v2.access", status: 500, times: 3 });
    world.fake.advance(12 * 3_600_000);
    const started = Date.now();
    await expect(session.conversation("CGEN1")).rejects.toBeDefined();
    expect(Date.now() - started).toBeLessThan(3000);
    expect((await world.slack.connections.get(alice.id, "o")).status).toBe("active");
    await world.stop();
  });

  test("with no winner the connection needs the person again, once the wait is over", async () => {
    const world = await createTestWorld({ rotation: true, slackOptions: { refreshWaitMs: 150 } });
    const alice = await world.connect({ appId: "A1", userId: "UALICE", ownerId: "o" });
    const session = await world.slack.session(alice.id, "o");
    world.fake.failNext({ method: "oauth.v2.access", error: "invalid_refresh_token" });
    world.fake.advance(12 * 3_600_000);
    const started = Date.now();
    await expect(session.conversation("CGEN1")).rejects.toMatchObject({ kind: "auth" });
    expect(Date.now() - started).toBeGreaterThanOrEqual(140);
    expect(Date.now() - started).toBeLessThan(900);
    expect((await world.slack.connections.get(alice.id, "o")).status).toBe("needs_reauth");
    await world.stop();
  });
});

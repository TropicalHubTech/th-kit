// What a pause, a token that died while a message waited, a stop and a stalled body each owe: a paused connection reads nothing even
// when the pause comes between two reads, a message that waited and lost its listener is told, a stop leaves no timer and starts
// nothing more, a body that never ends is cut, and a send that never left is not "unknown".
import { AsyncLocalStorage } from "node:async_hooks";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { Caller } from "./caller.ts";
import { downloadFile } from "./files.ts";
import { createMemoryDedupe, type Undelivered } from "./listener.ts";
import { createMemoryJournal } from "./memory.ts";
import type { SlackFileRef } from "./messages.ts";
import { createTestWorld, type FakeSlack } from "./testing.ts";
import { createTransport } from "./transport.ts";
import type { DeliveryJournal } from "./types.ts";

const tick = (ms = 0) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const everything = { kinds: ["public_channel", "private_channel", "im", "mpim"] } as const;

async function until(condition: () => boolean, ms = 4000) {
  const end = Date.now() + ms;
  while (!condition() && Date.now() < end) await tick(2);
}

/** Marks the async chain of the test that watches, so the timers of work that other tests left behind are not counted. */
const watcher = new AsyncLocalStorage<object>();

/** Timers made while it runs and not yet cleared or fired. */
function watchTimers() {
  const token = {};
  watcher.enterWith(token);
  const live = new Set<unknown>();
  const real = { setTimeout, clearTimeout };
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
  globalThis.clearTimeout = ((handle: never) => {
    live.delete(handle);
    real.clearTimeout(handle);
  }) as typeof clearTimeout;
  return { live, restore: () => void Object.assign(globalThis, real) };
}

const rejections: unknown[] = [];
const onRejection = (reason: unknown) => void rejections.push(reason);
beforeEach(() => {
  rejections.length = 0;
  process.on("unhandledRejection", onRejection);
});
afterEach(() => void process.off("unhandledRejection", onRejection));

describe("a paused connection reads nothing", () => {
  test("not even when the pause comes while the kit waits on the project's dedupe store", async () => {
    let pauseNow: (() => Promise<unknown>) | null = null;
    const inner = createMemoryDedupe();
    const dedupe = {
      ...inner,
      claim: async (key: string) => {
        if (pauseNow) {
          const pause = pauseNow;
          pauseNow = null;
          await pause();
        }
        return inner.claim(key);
      },
    };
    const world = await createTestWorld({ listen: { dedupe, maintainEveryMs: 0 } });
    const alice = await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "oa",
      hears: everything,
    });
    pauseNow = () => world.slack.connections.pause(alice.id, "oa");
    const before = world.fake.calls().length;
    world.fake.say({ channel: "GPRIV1", user: "UCAROL", text: "private words" });
    await world.settle();
    const asPerson = world.fake
      .calls()
      .slice(before)
      .filter((call) => String(call.as).startsWith("user:"));
    expect(asPerson).toEqual([]);
    expect(world.delivered).toEqual([]);
    await world.stop();
  });
});

describe("a message that waited while its token died", () => {
  test("is told to the project, by connection, and never silently dropped", async () => {
    const notices: Undelivered[] = [];
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => void (release = resolve));
    const world = await createTestWorld({
      listen: {
        concurrency: 1,
        maintainEveryMs: 0,
        onMessage: async () => void (await gate),
        onUndelivered: (notice) => void notices.push(notice),
      },
    });
    const alice = await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "oa",
      hears: everything,
    });
    const session = await world.slack.session(alice.id, "oa");
    world.fake.say({ channel: "CGEN1", user: "UBOB", text: "first holds the only place" });
    await tick(50);
    world.fake.say({ channel: "CGEN1", user: "UBOB", text: "second waits in the queue" });
    await tick(50);
    world.fake.revokeTokensSilently("A1", "UALICE");
    await session.send({ channel: "CGEN1", text: "x" }).catch(() => undefined);
    release();
    await world.settle();
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatchObject({
      reason: "membership_unverified",
      identity: null,
      connections: [{ connectionId: alice.id }],
    });
    await world.stop();
  });
});

describe("a stop leaves no timer and starts nothing more", () => {
  test("a journal that never answers the last frame holds no timer after the stop", async () => {
    const watched = watchTimers();
    try {
      const inner = createMemoryJournal();
      const journal: DeliveryJournal = {
        ...inner,
        saveLastFrame: () => new Promise<void>(() => undefined),
      };
      const world = await createTestWorld({
        slackOptions: { journal, projectTimeoutMs: 5000 },
        listen: { maintainEveryMs: 0 },
      });
      await world.connect({ appId: "A1", userId: "UALICE", ownerId: "oa", hears: everything });
      await world.listening.stop({ timeoutMs: 100 });
      await until(() => watched.live.size === 0, 150);
      expect([...watched.live]).toEqual([]);
      expect(rejections).toEqual([]);
    } finally {
      watched.restore();
    }
  });

  test("the wait before a second attempt ends at the stop, and the attempt is not made", async () => {
    const watched = watchTimers();
    try {
      let calls = 0;
      const world = await createTestWorld({
        slackOptions: { sleep: undefined as never },
        listen: {
          maintainEveryMs: 0,
          deliveryAttempts: 3,
          onMessage: async () => {
            calls += 1;
            throw new Error("handler failed");
          },
        },
      });
      await world.connect({ appId: "A1", userId: "UALICE", ownerId: "oa", hears: everything });
      world.fake.say({ channel: "CGEN1", user: "UBOB", text: "hello" });
      await until(() => calls === 1);
      await world.listening.stop({ timeoutMs: 10 });
      expect([...watched.live]).toEqual([]);
      await tick(400);
      expect(calls).toBe(1);
    } finally {
      watched.restore();
    }
  });

  test("a record that lands after the stop is taken off the journal", async () => {
    const inner = createMemoryJournal();
    let land: () => void = () => undefined;
    const landed = new Promise<void>((resolve) => void (land = resolve));
    const journal: DeliveryJournal = {
      ...inner,
      record: async (entry, leaseMs) => {
        await landed;
        return inner.record(entry, leaseMs);
      },
    };
    const world = await createTestWorld({
      slackOptions: { journal, projectTimeoutMs: 20_000 },
      listen: { maintainEveryMs: 0 },
    });
    await world.connect({ appId: "A1", userId: "UALICE", ownerId: "oa", hears: everything });
    world.fake.say({ channel: "CGEN1", user: "UBOB", text: "hello" });
    await tick(100);
    await world.listening.stop({ timeoutMs: 100 });
    land();
    await tick(150);
    expect(inner.entries()).toEqual([]);
  });
});

describe("a body that never ends", () => {
  test("a download is cut at its own deadline, headers and body together", async () => {
    const stalled = () =>
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(new Uint8Array([1, 2, 3]));
          },
        }),
        { status: 200, headers: { "content-type": "text/plain" } },
      );
    const caller = {
      userToken: async () => "xoxp-1",
      transport: createTransport({ fetch: async () => stalled() }),
    } as unknown as Caller;
    const file: SlackFileRef = {
      id: "F1",
      name: "a.txt",
      mimeType: "text/plain",
      size: null,
      isExternal: false,
      isUnavailable: false,
      urlPrivate: "https://files.slack.com/files-pri/T1-F1/a.txt",
      urlPrivateDownload: "https://files.slack.com/files-pri/T1-F1/download/a.txt",
      permalink: null,
    };
    const outcome = await Promise.race([
      downloadFile(caller, file, { timeoutMs: 100 }).then(
        () => "done",
        (error: unknown) => (error as { kind?: string }).kind,
      ),
      tick(3000).then(() => "hung"),
    ]);
    expect(outcome).toBe("unavailable");
  });
});

describe("a send that never left", () => {
  test("is not reported as an unknown outcome when the refresh before it was unsure", async () => {
    let fake: FakeSlack | undefined;
    let hang = false;
    const world = await createTestWorld({
      rotation: true,
      onFake: (created) => void (fake = created),
      slackOptions: {
        timeoutMs: 100,
        fetch: (url, init) =>
          hang && url.includes("oauth.v2.access")
            ? new Promise<Response>(() => undefined)
            : (fake as FakeSlack).fetch(url, init),
      },
    });
    const alice = await world.connect({ appId: "A1", userId: "UALICE", ownerId: "oa" });
    const session = await world.slack.session(alice.id, "oa");
    (fake as FakeSlack).advance(13 * 3600 * 1000);
    hang = true;
    const before = world.fake.messagesOf("CGEN1").length;
    const error = await session.send({ channel: "CGEN1", text: "x" }).then(
      () => null,
      (failure: unknown) => failure as { kind: string },
    );
    expect(error?.kind).toBe("unavailable");
    expect(world.fake.messagesOf("CGEN1").length).toBe(before);
    await world.stop();
  });
});

// What a stop reaches: every wait of the listening run ends at once and leaves no timer, whoever started the work (the socket, the
// upkeep, the project's own web route, a callback, the transport), while what is not the run's (a callback's own public calls, the
// start of a download from the project) is left alone. A deadline of the project that is far away must never be what ends a wait.
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { Caller } from "./caller.ts";
import { runOf } from "./deadline.ts";
import { downloadFile } from "./files.ts";
import { createMemoryJournal, createMemoryConnectionStore } from "./memory.ts";
import type { SlackFileRef } from "./messages.ts";
import { createSocketRunner } from "./socket.ts";
import { createFakeSlack, createTestWorld, type FakeSlack } from "./testing.ts";
import { createTransport } from "./transport.ts";

const tick = (ms = 0) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const never = () => new Promise<never>(() => undefined);
const everything = { kinds: ["public_channel", "private_channel", "im", "mpim"] } as const;
/** A deadline nobody waits for: a wait that is still on it after a stop was not ended by the stop. */
const FAR = 61_234;

async function until(condition: () => boolean, ms = 4000) {
  const end = Date.now() + ms;
  while (!condition() && Date.now() < end) await tick(2);
}

/** True when the work ended, one way or the other, in time. */
const ends = (work: Promise<unknown>, ms = 3000) =>
  Promise.race([
    work.then(
      () => true,
      () => true,
    ),
    tick(ms).then(() => false),
  ]);

/** The timers of `FAR` milliseconds that are still on: what a stop must leave empty. */
function farTimers() {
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
    if (ms === FAR) live.add(handle);
    return handle;
  }) as unknown as typeof setTimeout;
  globalThis.clearTimeout = ((handle: never) => {
    live.delete(handle);
    real.clearTimeout(handle);
  }) as typeof clearTimeout;
  return {
    live,
    restore: () => void Object.assign(globalThis, real),
  };
}

let watched: ReturnType<typeof farTimers> | null = null;
beforeEach(() => void (watched = farTimers()));
afterEach(() => {
  watched?.restore();
  watched = null;
});

const messageIn = (channel: string, id: string, ts = "1700000000.000100") => ({
  type: "event_callback",
  team_id: "T1",
  api_app_id: "A1",
  event_id: id,
  event_context: "c",
  event: {
    type: "message",
    channel,
    channel_type: channel.startsWith("C") ? "channel" : "group",
    user: "UCAROL",
    text: "hello",
    ts,
    event_ts: ts,
  },
  authorizations: [{ team_id: "T1", user_id: "UALICE", is_bot: false }],
});

describe("a stop ends what the project's own web route started", () => {
  test("a message that waits for the journal when the stop comes", async () => {
    let hang = false;
    const inner = createMemoryJournal();
    const journal = {
      ...inner,
      record: (...args: Parameters<typeof inner.record>) =>
        hang ? never() : inner.record(...args),
    };
    const world = await createTestWorld({
      slackOptions: { journal, projectTimeoutMs: FAR },
      listen: { socket: false, maintainEveryMs: 0 },
    });
    await world.connect({ appId: "A1", userId: "UALICE", ownerId: "oa", hears: everything });
    hang = true;
    const pending = world.slack.listener.accept("A1", messageIn("CGEN1", "EvA1"));
    await tick(30);
    await world.listening.stop({ timeoutMs: 100 });
    expect(await ends(pending, 1500)).toBe(true);
    await tick(30);
    expect([...(watched as ReturnType<typeof farTimers>).live]).toEqual([]);
  });

  test("a message that waits for the store when the stop comes", async () => {
    let hang = false;
    const inner = createMemoryConnectionStore();
    const store = {
      ...inner,
      listByTeam: (...args: Parameters<typeof inner.listByTeam>) =>
        hang ? never() : inner.listByTeam(...args),
    };
    const world = await createTestWorld({
      slackOptions: { store, projectTimeoutMs: FAR },
      listen: { socket: false, maintainEveryMs: 0 },
    });
    await world.connect({ appId: "A1", userId: "UALICE", ownerId: "oa", hears: everything });
    hang = true;
    const pending = world.slack.listener.receive("A1", messageIn("CGEN1", "EvR1") as never);
    await tick(30);
    await world.listening.stop({ timeoutMs: 100 });
    expect(await ends(pending, 1500)).toBe(true);
    await tick(30);
    expect([...(watched as ReturnType<typeof farTimers>).live]).toEqual([]);
  });

  test("an upkeep that waits for the journal when the stop comes", async () => {
    let hang = false;
    const inner = createMemoryJournal();
    const journal = {
      ...inner,
      claimExpired: (...args: Parameters<typeof inner.claimExpired>) =>
        hang ? never() : inner.claimExpired(...args),
    };
    const world = await createTestWorld({
      slackOptions: { journal, projectTimeoutMs: FAR },
      listen: { socket: false, maintainEveryMs: 0 },
    });
    // The first upkeep of the listen is over before the journal stops answering.
    await world.settle();
    await tick(20);
    hang = true;
    const pending = world.slack.listener.maintain();
    await tick(30);
    await world.listening.stop({ timeoutMs: 100 });
    expect(await ends(pending, 1500)).toBe(true);
    await tick(30);
    expect([...(watched as ReturnType<typeof farTimers>).live]).toEqual([]);
  });

  test("the first upkeep of a listen that waits for the journal when the stop comes", async () => {
    const inner = createMemoryJournal();
    const journal = { ...inner, claimExpired: () => never() };
    const world = await createTestWorld({
      slackOptions: { journal, projectTimeoutMs: FAR },
      listen: { socket: false, maintainEveryMs: 0 },
    });
    await tick(30);
    await world.listening.stop({ timeoutMs: 100 });
    await tick(30);
    expect([...(watched as ReturnType<typeof farTimers>).live]).toEqual([]);
  });
});

describe("a stop ends what the stop itself asks of the project", () => {
  test("the entries that could not be settled are tried again without being waited for beyond the stop", async () => {
    let settles = 0;
    const inner = createMemoryJournal();
    const journal = {
      ...inner,
      settle: (_id: string) => {
        settles += 1;
        return settles === 1 ? Promise.reject(new Error("journal blinked")) : never();
      },
    };
    const world = await createTestWorld({
      slackOptions: { journal, projectTimeoutMs: FAR },
      listen: { maintainEveryMs: 0 },
    });
    await world.connect({ appId: "A1", userId: "UALICE", ownerId: "oa", hears: everything });
    world.fake.say({ channel: "CGEN1", user: "UBOB", text: "delivered, not settled" });
    await until(() => settles >= 1);
    await world.settle();
    await world.listening.stop({ timeoutMs: 100 });
    await tick(30);
    expect(settles).toBeGreaterThanOrEqual(2);
    expect([...(watched as ReturnType<typeof farTimers>).live]).toEqual([]);
  });
});

describe("a stop ends what the sockets and the transport were waiting for", () => {
  test("an app token that failed once and then never comes", async () => {
    let asked = 0;
    const world = await createTestWorld({
      slackOptions: {
        projectTimeoutMs: FAR,
        apps: [
          {
            appId: "A1",
            teamId: "T1",
            clientId: "cid1",
            clientSecret: "secret1",
            appToken: () => (++asked === 1 ? Promise.reject(new Error("not yet")) : never()),
          },
          {
            appId: "A2",
            teamId: "T2",
            clientId: "cid2",
            clientSecret: "secret2",
            appToken: "xapp-2",
          },
        ],
      },
      listen: { maintainEveryMs: 0, baseBackoffMs: 1, maxBackoffMs: 4 },
    });
    await until(() => asked >= 2);
    expect(asked).toBeGreaterThanOrEqual(2);
    await world.listening.stop({ timeoutMs: 100 });
    await tick(30);
    expect([...(watched as ReturnType<typeof farTimers>).live]).toEqual([]);
  });

  test("a read of Slack that never answers", async () => {
    let fake: FakeSlack | undefined;
    let hang = false;
    let reached = false;
    const world = await createTestWorld({
      onFake: (created) => void (fake = created),
      slackOptions: {
        timeoutMs: FAR,
        fetch: (url, init) => {
          if (hang && url.includes("conversations.members")) {
            reached = true;
            return never();
          }
          return (fake as FakeSlack).fetch(url, init);
        },
      },
      listen: { maintainEveryMs: 0 },
    });
    await world.connect({ appId: "A1", userId: "UALICE", ownerId: "oa", hears: everything });
    hang = true;
    world.fake.say({ channel: "GPRIV1", user: "UCAROL", text: "who is in it?" });
    await until(() => reached);
    expect(reached).toBe(true);
    await world.listening.stop({ timeoutMs: 100 });
    await tick(30);
    expect([...(watched as ReturnType<typeof farTimers>).live]).toEqual([]);
  });

  test("a gap that waits for the store of connections", async () => {
    let hang = false;
    const inner = createMemoryConnectionStore();
    const store = {
      ...inner,
      listByTeam: (...args: Parameters<typeof inner.listByTeam>) =>
        hang ? never() : inner.listByTeam(...args),
    };
    const gaps: unknown[] = [];
    const world = await createTestWorld({
      slackOptions: { store, projectTimeoutMs: FAR },
      listen: {
        maintainEveryMs: 0,
        callbackTimeoutMs: FAR,
        onGap: (gap) => void gaps.push(gap),
      },
    });
    await world.connect({ appId: "A1", userId: "UALICE", ownerId: "oa", hears: everything });
    world.fake.advance(40_000);
    world.fake.say({ channel: "CGEN1", user: "UCAROL", text: "a frame is written" });
    await world.settle();
    hang = true;
    world.fake.dropConnections("A1");
    await tick(150);
    expect(gaps).toEqual([]);
    await world.listening.stop({ timeoutMs: 100 });
    await tick(30);
    expect([...(watched as ReturnType<typeof farTimers>).live]).toEqual([]);
  });

  test("a callback of the project that never ends (the socket gave up)", async () => {
    let told = 0;
    const world = await createTestWorld({
      onFake: (fake) =>
        fake.failNext({ method: "apps.connections.open", error: "invalid_auth", times: 2 }),
      listen: {
        maintainEveryMs: 0,
        callbackTimeoutMs: FAR,
        onFatal: () => {
          told += 1;
          return never();
        },
      },
    });
    await until(() => told > 0);
    expect(told).toBeGreaterThan(0);
    await world.listening.stop({ timeoutMs: 100 });
    await tick(30);
    expect([...(watched as ReturnType<typeof farTimers>).live]).toEqual([]);
  });
});

describe("a socket that waits for the app token", () => {
  test("is ended by its own stop, so that the first attempt does not hold the start for good", async () => {
    const app = {
      appId: "A1",
      teamId: "T1",
      clientId: "c",
      clientSecret: "s",
      appToken: () => never(),
    };
    const fake = createFakeSlack({ apps: [{ ...app, appToken: "xapp-1" }] });
    const runner = createSocketRunner({
      app,
      transport: createTransport({ fetch: fake.fetch, now: fake.now }),
      random: () => 0,
      accept: async () => true,
      createSocket: (url: string) => fake.createSocket(url),
    });
    const starting = runner.start();
    await tick(30);
    await runner.stop();
    expect(await ends(starting, 1500)).toBe(true);
    expect(runner.status().state).toBe("stopped");
  });
});

describe("what a callback does is not the run's", () => {
  test("a public call that a notice callback makes after the stop is a public call", async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => void (release = resolve));
    let outcome = "not run";
    const world = await createTestWorld({
      listen: {
        maintainEveryMs: 0,
        deliveryAttempts: 1,
        onMessage: async () => {
          throw new Error("the handler failed");
        },
        onDeliveryFailed: async () => {
          await gate;
          const session = await world.slack.session("A1:T1:UALICE", "oa");
          outcome = await session.send({ channel: "CGEN1", text: "reply" }).then(
            () => "sent",
            (error: unknown) => String(error),
          );
        },
      },
    });
    await world.connect({ appId: "A1", userId: "UALICE", ownerId: "oa", hears: everything });
    world.fake.say({ channel: "CGEN1", user: "UBOB", text: "hello" });
    await tick(80);
    await world.listening.stop({ timeoutMs: 100 });
    release();
    await until(() => outcome !== "not run");
    expect(outcome).toBe("sent");
  });
});

describe("a download", () => {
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
  const callerOn = (fetch: (url: string, init: RequestInit) => Promise<Response>) =>
    ({
      userToken: async () => "xoxp-1",
      transport: createTransport({ fetch }),
    }) as unknown as Caller;

  test("whose headers never come is cut at its deadline, even by a fetch that ignores its signal", async () => {
    const caller = callerOn(() => never());
    const outcome = downloadFile(caller, file, { timeoutMs: 60 }).then(
      () => "downloaded",
      (error: unknown) => (error as { kind?: string }).kind,
    );
    expect(await Promise.race([outcome, tick(1500).then(() => "hung")])).toBe("unavailable");
  });

  test("whose body never ends stops with the run that asked", async () => {
    const stalled = () =>
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(new Uint8Array([1, 2, 3]));
          },
        }),
        { status: 200, headers: { "content-type": "text/plain" } },
      );
    const run = new AbortController();
    const outcome = runOf.run(run.signal, () =>
      downloadFile(
        callerOn(async () => stalled()),
        file,
        { timeoutMs: FAR },
      ).then(
        () => "downloaded",
        (error: unknown) => (error as { kind?: string }).kind,
      ),
    );
    await tick(40);
    run.abort();
    expect(await Promise.race([outcome, tick(1500).then(() => "hung")])).toBe("unavailable");
  });

  test("that takes a moment is not cut by a deadline made for something else", async () => {
    const slow = async () => {
      await tick(30);
      return new Response("hello", { status: 200, headers: { "content-type": "text/plain" } });
    };
    const downloaded = await downloadFile(callerOn(slow), file);
    expect(new TextDecoder().decode(downloaded.bytes)).toBe("hello");
  });
});

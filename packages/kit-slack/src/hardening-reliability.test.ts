// What an attack on reliability found: each test here was a reproduced failure. What was acknowledged is never lost without the
// project being told, a quiet socket is replaced, work is bounded, and what a read could not say it says.
import { describe, expect, test } from "bun:test";
import { createSlack } from "./client.ts";
import { isSlackError } from "./errors.ts";
import {
  createMemoryConnectionStore,
  createMemoryJournal,
  createMemoryStateStore,
} from "./memory.ts";
import { emptyMarker } from "./reading.ts";
import { splitText, TEXT_MAX } from "./send.ts";
import { createSocketRunner } from "./socket.ts";
import { createTestWorld, createFakeSlack, type FakeSlack } from "./testing.ts";
import { createTransport } from "./transport.ts";
import type { DeliveryJournal } from "./types.ts";

const tick = (ms = 0) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const everything = { kinds: ["public_channel", "private_channel", "im", "mpim"] } as const;

async function aliceWorld(options: Parameters<typeof createTestWorld>[0] = {}) {
  const world = await createTestWorld(options);
  const alice = await world.connect({
    appId: "A1",
    userId: "UALICE",
    ownerId: "owner-alice",
    hears: everything,
  });
  return { world, alice };
}

async function until(condition: () => boolean, ms = 2000) {
  const end = Date.now() + ms;
  while (!condition() && Date.now() < end) await tick(2);
}

describe("what was acknowledged is not lost in silence", () => {
  test("a journal that cannot write leaves the envelope unacknowledged, so Slack sends it again", async () => {
    let broken = true;
    const inner = createMemoryJournal();
    const journal: DeliveryJournal = {
      ...inner,
      record: async (entry, leaseMs) => {
        if (broken) throw new Error("journal down");
        return inner.record(entry, leaseMs);
      },
    };
    const { world } = await aliceWorld({ slackOptions: { journal } });
    world.fake.say({ channel: "CGEN1", user: "UCAROL", text: "needs the journal" });
    await world.settle();
    expect(world.fake.unacked()).toHaveLength(1);
    expect(world.delivered).toHaveLength(0);
    broken = false;
    expect(world.fake.redeliverUnacked()).toBe(1);
    await world.settle();
    expect(world.fake.unacked()).toEqual([]);
    expect(world.delivered.map((item) => item.message?.text)).toEqual(["needs the journal"]);
    expect(inner.entries()).toEqual([]);
    await world.stop();
  });

  test("a failure of the store after the acknowledgement reaches the project, with the identity and no text", async () => {
    const base = createMemoryConnectionStore();
    let broken = false;
    let reads = 0;
    // The database answers while the envelope is taken, and is down when the message is decided.
    const store = {
      ...base,
      listByTeam: async (appId: string, teamId: string) => {
        reads += 1;
        if (broken && reads > 1) throw new Error("database down");
        return base.listByTeam(appId, teamId);
      },
    };
    const undelivered: unknown[] = [];
    const { world } = await aliceWorld({
      slackOptions: { store },
      listen: { onUndelivered: (item) => void undelivered.push(item) },
    });
    broken = true;
    reads = 0;
    world.fake.say({ channel: "CGEN1", user: "UCAROL", text: "SECRET-TEXT" });
    await world.settle();
    expect(undelivered).toHaveLength(1);
    expect(undelivered[0]).toMatchObject({
      appId: "A1",
      reason: "error",
      change: "created",
      identity: { channelId: "CGEN1" },
      connections: [{ connectionId: "A1:T1:UALICE", ownerId: "owner-alice" }],
    });
    expect(JSON.stringify(undelivered)).not.toContain("SECRET-TEXT");
    expect(JSON.stringify(world.logs)).not.toContain("SECRET-TEXT");
    await world.stop();
  });

  test("a handler that gives up is reported by its identity as well, and one that hangs is cut off", async () => {
    const undelivered: string[] = [];
    const failed: string[] = [];
    const { world } = await aliceWorld({
      listen: {
        onMessage: () => new Promise<void>(() => undefined),
        handlerTimeoutMs: 20,
        handlerAbortGraceMs: 20,
        deliveryAttempts: 1,
        onUndelivered: (item) => void undelivered.push(item.reason),
        onDeliveryFailed: (id) => void failed.push(id),
      },
    });
    world.fake.say({ channel: "CGEN1", user: "UCAROL", text: "never handled" });
    await until(() => failed.length > 0);
    expect(failed).toHaveLength(1);
    await world.settle();
    expect(undelivered).toEqual(["error"]);
    await world.stop();
  });

  test("what a process that is gone left in the journal is reported as undelivered, once, to the people who still listen", async () => {
    const journal = createMemoryJournal();
    const undelivered: unknown[] = [];
    const { world } = await aliceWorld({
      slackOptions: { journal },
      listen: { onUndelivered: (item) => void undelivered.push(item), maintainEveryMs: 0 },
    });
    await journal.record(
      {
        id: "left-over",
        appId: "A1",
        teamId: "T1",
        channelId: "CGEN1",
        ts: "1700000000.000100",
        eventId: "Ev1",
        change: "edited",
        kind: "public_channel",
        connectionIds: ["A1:T1:UALICE", "A1:T1:UGONE"],
        instance: "a-process-that-died",
      },
      0,
    );
    expect(await world.slack.listener.maintain()).toEqual({ recovered: 1 });
    expect(undelivered).toEqual([
      {
        appId: "A1",
        teamId: "T1",
        change: "edited",
        identity: { channelId: "CGEN1", ts: "1700000000.000100" },
        messageTs: "1700000000.000100",
        eventTs: null,
        eventId: "Ev1",
        // The connection that is gone is not named.
        connections: [{ connectionId: "A1:T1:UALICE", ownerId: "owner-alice" }],
        reason: "recovered",
      },
    ]);
    expect(journal.entries()).toEqual([]);
    await world.stop();
  });

  test("stopping waits for the work in hand up to a deadline, says what is left, and gives it back to the journal", async () => {
    const journal = createMemoryJournal();
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const { world } = await aliceWorld({
      slackOptions: { journal },
      listen: { onMessage: () => gate, concurrency: 2, handlerTimeoutMs: 60_000 },
    });
    for (let index = 0; index < 5; index++)
      world.fake.say({ channel: "CGEN1", user: "UCAROL", text: `m${index}` });
    await tick(20);
    const started = Date.now();
    const result = await world.listening.stop({ timeoutMs: 40 });
    const waited = Date.now() - started;
    expect(waited).toBeGreaterThanOrEqual(35);
    expect(waited).toBeLessThan(2000);
    expect(result.unfinished).toBeGreaterThanOrEqual(2);
    const left = journal.entries();
    expect(left.length).toBeGreaterThanOrEqual(2);
    // Given back: any live process may take them over at once.
    const taken = await journal.claimExpired("another", 30_000, 100);
    expect(taken.map((entry) => entry.id).sort()).toEqual(left.map((entry) => entry.id).sort());
    release();
  });

  test("stopping after the work finished leaves nothing", async () => {
    const { world } = await aliceWorld();
    world.fake.say({ channel: "CGEN1", user: "UCAROL", text: "quick" });
    await world.settle();
    expect(await world.listening.stop()).toEqual({ unfinished: 0 });
  });
});

describe("work is bounded", () => {
  test("no more handlers run at once than the limit, and envelopes beyond the queue wait unacknowledged, with one gap", async () => {
    let running = 0;
    let most = 0;
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const gaps: { from: number | null; to: number }[] = [];
    const handled: string[] = [];
    const { world } = await aliceWorld({
      listen: {
        concurrency: 2,
        queueMax: 3,
        // Longer than the rounds of redelivery below, so a slow machine does not split one overload into two gaps.
        overloadQuietMs: 400,
        onGap: (gap) => void gaps.push(gap),
        onMessage: async (message) => {
          handled.push(message.message?.text ?? "");
          running += 1;
          most = Math.max(most, running);
          await gate;
          running -= 1;
        },
      },
    });
    for (let index = 0; index < 10; index++)
      world.fake.say({ channel: "CGEN1", user: "UCAROL", text: `m${index}` });
    await until(() => handled.length >= 2 && world.fake.unacked().length >= 4);
    await tick(20);
    expect(most).toBeLessThanOrEqual(2);
    expect(world.fake.unacked().length).toBeGreaterThanOrEqual(4);
    release();
    await world.settle();
    for (let round = 0; round < 4 && world.fake.unacked().length > 0; round++) {
      world.fake.redeliverUnacked();
      await world.settle();
    }
    expect(world.fake.unacked()).toEqual([]);
    expect(new Set(handled).size).toBe(10);
    await until(() => gaps.length >= 1, 4000);
    await tick(60);
    expect(gaps).toHaveLength(1);
    await world.stop();
  });
});

function runnerRig(extra: Record<string, unknown> = {}) {
  const app = { appId: "A1", teamId: "T1", clientId: "c", clientSecret: "s", appToken: "xapp-1" };
  const fake = createFakeSlack({ apps: [app] });
  const transport = createTransport({
    fetch: fake.fetch,
    now: fake.now,
    sleep: async (ms) => fake.advance(ms),
  });
  const gaps: { appId: string; from: number; to: number }[] = [];
  const fatal: string[] = [];
  return {
    fake,
    gaps,
    fatal,
    make: (options: Record<string, unknown> = {}) =>
      createSocketRunner({
        app,
        transport,
        random: () => 0,
        stableAfterMs: 0,
        createSocket: (url: string) => fake.createSocket(url),
        accept: async () => true,
        onGap: (gap: { appId: string; from: number; to: number }) => void gaps.push(gap),
        onFatal: (reason: string) => void fatal.push(reason),
        ...extra,
        ...options,
      } as Parameters<typeof createSocketRunner>[0]),
  };
}

describe("the sockets", () => {
  test("a socket that goes silent is replaced, and the gap starts at the last frame", async () => {
    const rig = runnerRig({ watchdogIntervalMs: 5, silenceTimeoutMs: 30_000 });
    const runner = rig.make();
    await runner.start();
    const lastFrame = rig.fake.now();
    rig.fake.muteSockets("A1");
    rig.fake.advance(35_000);
    await until(() => rig.gaps.length > 0);
    expect(rig.gaps).toHaveLength(1);
    expect(rig.gaps[0]?.from).toBe(lastFrame);
    expect(runner.status().connections).toBe(1);
    expect(rig.fake.socketCount("A1")).toBe(1);
    await runner.stop();
  });

  test("a quiet socket that is still pinged by Slack is kept", async () => {
    const rig = runnerRig({ watchdogIntervalMs: 5, silenceTimeoutMs: 30_000 });
    const runner = rig.make();
    await runner.start();
    rig.fake.advance(20_000);
    rig.fake.ping("A1");
    rig.fake.advance(20_000);
    await tick(30);
    expect(rig.gaps).toEqual([]);
    expect(rig.fake.socketCount("A1")).toBe(1);
    await runner.stop();
  });

  test("a start that finds a frame time from the last run reports the time since it as a gap; with none, no gap", async () => {
    const withRecord = runnerRig();
    const earlier = withRecord.fake.now() - 600_000;
    const runner = withRecord.make({ lastFrameAt: earlier });
    await runner.start();
    expect(withRecord.gaps).toEqual([{ appId: "A1", from: earlier, to: withRecord.fake.now() }]);
    await runner.stop();
    const fresh = runnerRig();
    const first = fresh.make();
    await first.start();
    expect(fresh.gaps).toEqual([]);
    await first.stop();
  });

  test("the last frame time is written for the next start", async () => {
    const journal = createMemoryJournal();
    const { world } = await aliceWorld({ slackOptions: { journal } });
    world.fake.say({ channel: "CGEN1", user: "UCAROL", text: "frame" });
    await world.settle();
    const frame = world.listening.status().A1?.lastFrameAt ?? null;
    await world.listening.stop();
    expect(frame).not.toBeNull();
    expect(await journal.lastFrame("A1")).toBe(frame);
  });

  test("a stop that comes while the socket is opening closes the socket that opens afterwards", async () => {
    const rig = runnerRig();
    rig.fake.holdHello();
    const runner = rig.make();
    const started = runner.start();
    await tick(10);
    await runner.stop();
    rig.fake.releaseHello();
    await started;
    await tick(20);
    expect(runner.status().state).toBe("stopped");
    expect(runner.status().connections).toBe(0);
    expect(rig.fake.socketCount("A1")).toBe(0);
  });

  test("a stop that comes while Slack is being asked for the address opens no socket at all", async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const rig = runnerRig();
    const realFetch = rig.fake.fetch;
    const runner = rig.make({
      transport: createTransport({
        fetch: async (url, init) => {
          if (String(url).includes("apps.connections.open")) await gate;
          return realFetch(url, init);
        },
        now: rig.fake.now,
        sleep: async (ms) => rig.fake.advance(ms),
      }),
    });
    const started = runner.start();
    await tick(10);
    await runner.stop();
    release();
    await started;
    await tick(10);
    expect(rig.fake.socketCount("A1")).toBe(0);
    expect(runner.status().state).toBe("stopped");
  });

  test("a network that is down at the start does not keep the start from returning, and stop works", async () => {
    const rig = runnerRig();
    const runner = rig.make({
      transport: createTransport({
        fetch: async () => {
          throw new Error("network down");
        },
        sleep: (ms) => new Promise<void>((resolve) => setTimeout(resolve, Math.min(ms, 5))),
      }),
      baseBackoffMs: 5,
      maxBackoffMs: 10,
    });
    const started = Date.now();
    await runner.start();
    expect(Date.now() - started).toBeLessThan(1500);
    expect(runner.status().connections).toBe(0);
    await runner.stop();
    expect(runner.status().state).toBe("stopped");
  });

  test("a refresh and a drop at the same moment leave one socket", async () => {
    const { world } = await aliceWorld();
    world.fake.disconnect("A1", "warning");
    world.fake.dropConnections("A1");
    await tick(40);
    expect(world.fake.socketCount("A1")).toBe(1);
    await world.stop();
  });

  test("two disconnect frames on one socket open one replacement, however many rounds", async () => {
    const { world } = await aliceWorld();
    for (let round = 0; round < 4; round++) {
      world.fake.disconnect("A1", "warning");
      world.fake.disconnect("A1", "refresh_requested");
      await tick(15);
    }
    expect(world.fake.socketCount("A1")).toBe(1);
    expect(world.fake.maxSockets("A1")).toBeLessThanOrEqual(2);
    await world.stop();
  });

  test("any other reason closes the connection and comes back; a refusal that cannot change is fatal", async () => {
    const rig = runnerRig();
    const runner = rig.make();
    await runner.start();
    rig.fake.disconnect("A1", "too_many_websockets");
    await until(() => rig.gaps.length > 0);
    expect(rig.fake.socketCount("A1")).toBe(1);
    rig.fake.disconnect("A1", "link_disabled");
    await tick(10);
    expect(rig.fatal).toEqual(["link_disabled"]);
    expect(rig.fake.socketCount("A1")).toBe(0);
    await runner.stop();

    const refused = runnerRig();
    refused.fake.refuseConnections("user_removed_from_team");
    const other = refused.make();
    await other.start();
    expect(refused.fatal).toEqual(["user_removed_from_team"]);
  });
});

describe("the HTTP path", () => {
  test("a listener without sockets takes what an HTTP route hands it, and says when it holds it", async () => {
    const world = await createTestWorld({ listen: { socket: false } });
    await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "owner-alice",
      hears: everything,
    });
    expect(world.fake.socketCount("A1")).toBe(0);
    world.fake.say({ channel: "CGEN1", user: "UCAROL", text: "over http" });
    const payload = world.fake.emitted().at(-1)?.payload;
    expect(await world.slack.listener.accept("A1", payload)).toBe(true);
    await world.settle();
    expect(world.delivered.map((item) => item.message?.text)).toEqual(["over http"]);
    await world.stop();
  });

  test("before listen nothing is accepted, so Slack's own retry covers the start", async () => {
    const fake = createFakeSlack({
      apps: [{ appId: "A1", teamId: "T1", clientId: "c", clientSecret: "s", appToken: "xapp-1" }],
    });
    const slack = createSlack({
      apps: [{ appId: "A1", teamId: "T1", clientId: "c", clientSecret: "s", appToken: "xapp-1" }],
      store: createMemoryConnectionStore(),
      states: createMemoryStateStore(),
      fetch: fake.fetch,
      now: fake.now,
    });
    expect(await slack.listener.accept("A1", {})).toBe(false);
  });
});

describe("order", () => {
  test("a deletion that arrives first is not undone by the creation and the edit that arrive after it", async () => {
    const { world, alice } = await aliceWorld();
    const session = await world.slack.session(alice.id, "owner-alice");
    world.fake.holdEvents();
    const sent = await session.send({ channel: "CGEN1", text: "original" });
    await session.edit({ channel: "CGEN1", ts: sent.ts, text: "edited" });
    await session.remove({ channel: "CGEN1", ts: sent.ts });
    world.fake.releaseEvents({ reverse: true });
    await world.settle();
    expect(world.delivered.map((item) => item.change)).toEqual(["deleted"]);
    await world.stop();
  });

  test("an older edit that arrives late does not replace a newer one, and the event time is exposed", async () => {
    const { world, alice } = await aliceWorld();
    const session = await world.slack.session(alice.id, "owner-alice");
    const sent = await session.send({ channel: "CGEN1", text: "original" });
    await world.settle();
    world.fake.holdEvents();
    await session.edit({ channel: "CGEN1", ts: sent.ts, text: "second" });
    await session.edit({ channel: "CGEN1", ts: sent.ts, text: "third" });
    world.fake.releaseEvents({ reverse: true });
    await world.settle();
    const edits = world.delivered.filter((item) => item.change === "edited");
    expect(edits.map((item) => item.message?.text)).toEqual(["third"]);
    expect(edits[0]?.eventTs).not.toBeNull();
    expect(world.delivered[0]?.eventTs).not.toBeNull();
    await world.stop();
  });
});

describe("a read that cannot be whole says so", () => {
  test("an answer that is not Slack's, in the middle of a read, returns what was read and where it stopped", async () => {
    let fake: FakeSlack | undefined;
    let history = 0;
    const { world, alice } = await aliceWorld({
      historyPageMax: 2,
      onFake: (created) => void (fake = created),
      slackOptions: {
        sleep: async () => undefined,
        fetch: async (url, init) => {
          if (String(url).includes("/conversations.history") && ++history >= 2)
            return new Response("<html>proxy page, served as 200</html>", { status: 200 });
          return (fake as FakeSlack).fetch(url, init);
        },
      },
    });
    for (let index = 1; index <= 5; index++)
      world.fake.say({ channel: "CGEN1", user: "UCAROL", text: `m${index}` });
    const session = await world.slack.session(alice.id, "owner-alice");
    const read = await session.read("CGEN1", { marker: emptyMarker(), pageSize: 2 });
    expect(read.messages.length).toBeGreaterThanOrEqual(2);
    expect(read.complete).toBe(false);
    expect(read.cuts[0]?.reason).toBe("unavailable");
    expect(read.marker.backlog).not.toBeNull();
    await world.stop();
  });

  test("a read answered 200 with something that is not Slack's answer is unavailability, retried", async () => {
    let calls = 0;
    const sleeps: number[] = [];
    const transport = createTransport({
      fetch: async () => {
        calls += 1;
        return new Response("<html>oops</html>", { status: 200 });
      },
      sleep: async (ms) => void sleeps.push(ms),
    });
    const attempt = transport.call({
      method: "conversations.info",
      token: "x",
      access: "read",
      limiterKey: "k",
    });
    await expect(attempt).rejects.toMatchObject({ kind: "unavailable" });
    expect(calls).toBe(3);
    // A write in the same case is not retried: it may have happened.
    calls = 0;
    await expect(
      transport.call({ method: "chat.postMessage", token: "x", access: "write", limiterKey: "k" }),
    ).rejects.toMatchObject({ kind: "unknown_outcome" });
    expect(calls).toBe(1);
  });

  test("a 429 with no Retry-After waits longer each time instead of hammering", async () => {
    const sleeps: number[] = [];
    let calls = 0;
    const transport = createTransport({
      fetch: async () => {
        calls += 1;
        return calls < 3
          ? new Response("", { status: 429 })
          : Response.json({ ok: true, ts: "1.1" });
      },
      sleep: async (ms) => void sleeps.push(ms),
      now: () => 1_000_000,
    });
    await transport.call({
      method: "chat.postMessage",
      token: "x",
      access: "write",
      limiterKey: "k",
    });
    expect(sleeps).toEqual([1000, 2000]);
  });

  test("a reply to a message older than the window is not found, and the result says what the window was", async () => {
    const { world, alice } = await aliceWorld();
    const session = await world.slack.session(alice.id, "owner-alice");
    const old = world.fake.backdate({ channel: "CGEN1", user: "UBOB", text: "old parent" });
    const first = await session.read("CGEN1", { marker: emptyMarker(), threadWindowMs: 60_000 });
    expect(first.threads.tracked).toBe(1);
    world.fake.advance(10 * 60_000);
    world.fake.backdate({ channel: "CGEN1", user: "UBOB", text: "newer" });
    world.fake.advance(1000);
    world.fake.say({ channel: "CGEN1", user: "UBOB", text: "newest" });
    const second = await session.read("CGEN1", { marker: first.marker, threadWindowMs: 60_000 });
    // The old parent is dropped by Slack's own timestamps, whatever the machine clock says.
    expect(Object.keys(second.marker.threads)).not.toContain(old);
    expect(second.threads.windowMs).toBe(60_000);
    expect(second.editsAndDeletions).toBe("not_covered");
    await world.stop();
  });
});

describe("sending and settling", () => {
  test("a message that is settled in a busy channel is found by what Slack dated after the base, never an earlier identical one", async () => {
    const { world, alice } = await aliceWorld({ historyPageMax: 50 });
    const session = await world.slack.session(alice.id, "owner-alice");
    // The same words were sent before, and are still there.
    await session.send({ channel: "CGEN1", text: "hello once" });
    const base = await session.latestTs({ channel: "CGEN1" });
    // Rule changed from epoch seconds with a margin: the base is Slack's own ts, so no clock is involved.
    const none = await session.findOwnMessage({
      channel: "CGEN1",
      text: "hello once",
      afterTs: base,
    });
    expect(none).toMatchObject({ status: "unknown", reason: "not_seen" });
    world.fake.failNext({ method: "chat.postMessage", network: true, applied: true });
    await expect(session.send({ channel: "CGEN1", text: "hello once" })).rejects.toMatchObject({
      kind: "unknown_outcome",
    });
    for (let index = 0; index < 150; index++)
      world.fake.say({ channel: "CGEN1", user: "UCAROL", text: `noise${index}` });
    const found = await session.findOwnMessage({
      channel: "CGEN1",
      text: "hello once",
      afterTs: base,
    });
    expect(found.status).toBe("found");
    if (found.status === "found") {
      expect(found.messages).toHaveLength(1);
      expect((found.messages[0]?.ts ?? "") > base).toBe(true);
    }
    // Sent twice since the base, with pages in between: both are listed, the search does not stop at the first page that has one.
    await session.send({ channel: "CGEN1", text: "hello once" });
    const both = await session.findOwnMessage({
      channel: "CGEN1",
      text: "hello once",
      afterTs: base,
    });
    expect(both.status === "found" && both.messages.length).toBe(2);
    const never = await session.findOwnMessage({
      channel: "CGEN1",
      text: "what was never sent",
      afterTs: base,
    });
    expect(never.status).toBe("unknown");
    await world.stop();
  });

  test("the base of a thread is the newest reply of that thread", async () => {
    const { world, alice } = await aliceWorld();
    const session = await world.slack.session(alice.id, "owner-alice");
    const parent = await session.send({ channel: "CGEN1", text: "parent" });
    await session.send({ channel: "CGEN1", text: "reply", threadTs: parent.ts });
    const second = await session.send({ channel: "CGEN1", text: "reply two", threadTs: parent.ts });
    expect(await session.latestTs({ channel: "CGEN1", threadTs: parent.ts })).toBe(second.ts);
    await world.stop();
  });

  test("an upload whose last step is unconfirmed says which file", async () => {
    const { world, alice } = await aliceWorld();
    const session = await world.slack.session(alice.id, "owner-alice");
    world.fake.failNext({ method: "files.completeUploadExternal", network: true, applied: true });
    let caught: unknown;
    try {
      await session.upload({
        filename: "a.txt",
        bytes: new TextEncoder().encode("data"),
        channel: "CGEN1",
      });
    } catch (error) {
      caught = error;
    }
    expect(isSlackError(caught, "unknown_outcome")).toBe(true);
    expect((caught as { fileId: string | null }).fileId).toMatch(/^F/);
    await world.stop();
  });

  test("text over 4000 characters is refused for a post and for an edit alike, before Slack is called, counting characters", async () => {
    const { world, alice } = await aliceWorld();
    const session = await world.slack.session(alice.id, "owner-alice");
    const sent = await session.send({ channel: "CGEN1", text: "ok" });
    const long = "x".repeat(4_001);
    // The delivery of "ok" reads too: it is finished before the calls are counted.
    await world.settle();
    const before = world.fake.calls().length;
    await expect(session.send({ channel: "CGEN1", text: long })).rejects.toMatchObject({
      kind: "validation",
    });
    await expect(session.edit({ channel: "CGEN1", ts: sent.ts, text: long })).rejects.toMatchObject(
      {
        kind: "validation",
      },
    );
    expect(world.fake.calls().length).toBe(before);
    // 4,000 emoji are 8,000 UTF-16 units and 4,000 characters: allowed.
    const sentEmoji = await session.send({ channel: "CGEN1", text: "\u{1F600}".repeat(4_000) });
    expect(sentEmoji.timestamps).toEqual([sentEmoji.ts]);
    await world.stop();
  });

  test("a text Slack splits anyway is returned whole, and one it refuses to update is told", async () => {
    const { world, alice } = await aliceWorld();
    const token = world.fake.tokenOf("A1", "UALICE");
    const call = async (method: string, form: Record<string, string>) =>
      (await (
        await world.fake.fetch(`https://slack.com/api/${method}`, {
          method: "POST",
          headers: {
            authorization: `Bearer ${token}`,
            "content-type": "application/x-www-form-urlencoded",
          },
          body: new URLSearchParams(form).toString(),
        })
      ).json()) as Record<string, unknown>;
    const posted = await call("chat.postMessage", { channel: "CGEN1", text: "w".repeat(9_000) });
    expect(posted.ok).toBe(true);
    expect(posted.split_message_timestamps).toHaveLength(3);
    expect((posted.split_message_timestamps as string[]).at(-1)).toBe(posted.ts as string);
    const refused = await call("chat.update", {
      channel: "CGEN1",
      ts: String(posted.ts),
      text: "w".repeat(4_001),
    });
    expect(refused).toMatchObject({ ok: false, error: "msg_too_long" });
    void alice;
    await world.stop();
  });

  test("a long text is divided into pieces that fit and give the text back, never inside a link", async () => {
    const link = "<https://example.test/" + "a".repeat(30) + "|label>";
    const text = ("word ".repeat(790) + link + " ").repeat(3);
    const pieces = splitText(text);
    expect(pieces.length).toBeGreaterThan(1);
    expect(pieces.every((piece) => [...piece].length <= TEXT_MAX)).toBe(true);
    expect(pieces.join("")).toBe(text);
    for (const piece of pieces) {
      expect(piece.lastIndexOf("<") <= piece.lastIndexOf(">") || !piece.includes("<")).toBe(true);
    }
    expect(splitText("short")).toEqual(["short"]);
    expect(splitText("\u{1F600}".repeat(9), { max: 4 }).join("")).toBe("\u{1F600}".repeat(9));
    // One word longer than the limit is cut at the limit, not lost.
    expect(splitText("x".repeat(10), { max: 4 })).toEqual(["xxxx", "xxxx", "xx"]);
  });
});

describe("threads are checked in turn", () => {
  async function manyThreads(count: number) {
    const { world, alice } = await aliceWorld();
    const session = await world.slack.session(alice.id, "owner-alice");
    const parents: string[] = [];
    for (let index = 0; index < count; index++)
      parents.push(
        world.fake.backdate({ channel: "CGEN1", user: "UBOB", text: `thread ${index}` }),
      );
    return { world, session, parents };
  }

  test("a cap smaller than the threads still reaches every one of them over a few reads, and each read says what was missing", async () => {
    const { world, session, parents } = await manyThreads(5);
    // A reply in each thread, to see which ones were looked at.
    for (const [index, parent] of parents.entries())
      world.fake.backdate({
        channel: "CGEN1",
        user: "UBOB",
        text: `reply ${index}`,
        threadTs: parent,
      });
    let marker = emptyMarker();
    const seen = new Set<string>();
    const missing: string[] = [];
    for (let round = 0; round < 3; round++) {
      const read = await session.read("CGEN1", { marker, maxThreads: 2 });
      for (const message of read.messages)
        if (message.text.startsWith("reply")) seen.add(message.text);
      missing.push(read.cuts.map((cut) => `${cut.reason}:${cut.detail}`).join(","));
      marker = read.marker;
    }
    expect([...seen].sort()).toEqual(["reply 0", "reply 1", "reply 2", "reply 3", "reply 4"]);
    // 5 threads, 2 a read: 3 left, then 1 left, then none (the round is whole).
    expect(missing).toEqual(["thread_cap:3", "thread_cap:1", ""]);
    await world.stop();
  });

  test("a read has a ceiling of calls to Slack, says how many threads it did not check, and goes on from them", async () => {
    const { world, session, parents } = await manyThreads(6);
    for (const [index, parent] of parents.entries())
      world.fake.backdate({
        channel: "CGEN1",
        user: "UBOB",
        text: `reply ${index}`,
        threadTs: parent,
      });
    const reads = () =>
      world.fake
        .calls()
        .filter(
          (call) =>
            call.method === "conversations.history" || call.method === "conversations.replies",
        ).length;
    const before = reads();
    const first = await session.read("CGEN1", { marker: emptyMarker(), maxCalls: 4 });
    const used = reads() - before;
    expect(used).toBeLessThanOrEqual(4);
    expect(first.complete).toBe(false);
    expect(first.cuts.some((cut) => cut.reason === "call_cap")).toBe(true);
    const texts = new Set(first.messages.map((message) => message.text));
    let marker = first.marker;
    for (let round = 0; round < 4 && marker.threadQueue?.length; round++) {
      const next = await session.read("CGEN1", { marker, maxCalls: 4 });
      for (const message of next.messages) texts.add(message.text);
      marker = next.marker;
    }
    for (let index = 0; index < 6; index++) expect(texts.has(`reply ${index}`)).toBe(true);
    await world.stop();
  });
});

// What a second attack on reliability found: each test here was a reproduced failure. Two processes share one journal, a journal that
// is slow or down holds nobody up, a handler that runs too long is never copied, a callback that fails never ends the process, and a
// private message costs a bounded number of questions to Slack.
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createSlack, type Listening, type Slack } from "./client.ts";
import type { Undelivered } from "./listener.ts";
import {
  createMemoryConnectionStore,
  createMemoryJournal,
  createMemoryStateStore,
} from "./memory.ts";
import { createTestWorld, type TestWorld } from "./testing.ts";
import type { ConnectionStore, DeliveryJournal } from "./types.ts";

const tick = (ms = 0) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const everything = { kinds: ["public_channel", "private_channel", "im", "mpim"] } as const;

async function until(condition: () => boolean, ms = 2000) {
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

/** A second process: the same app, store, journal and Slack, with its own listener. */
async function secondProcess(
  world: TestWorld,
  shared: { store: ConnectionStore; journal: DeliveryJournal },
  listen: Partial<Parameters<Slack["listen"]>[0]> = {},
  now: () => number = world.fake.now,
): Promise<{ slack: Slack; listening: Listening; undelivered: Undelivered[] }> {
  const undelivered: Undelivered[] = [];
  const slack = createSlack({
    apps: [
      { appId: "A1", teamId: "T1", clientId: "cid1", clientSecret: "secret1", appToken: "xapp-1" },
      { appId: "A2", teamId: "T2", clientId: "cid2", clientSecret: "secret2", appToken: "xapp-2" },
    ],
    store: shared.store,
    states: createMemoryStateStore(),
    journal: shared.journal,
    fetch: world.fake.fetch,
    now,
    sleep: async (ms) => world.fake.advance(ms),
  });
  const listening = await slack.listen({
    onMessage: async () => undefined,
    onUndelivered: (item) => void undelivered.push(item),
    socket: false,
    maintainEveryMs: 0,
    ...listen,
  });
  return { slack, listening, undelivered };
}

/** The clock of the journal the processes of a test share: the fake clock of the world, once there is one. */
const clock = { now: (): number => Date.now() };

async function sharedWorld(
  listen: Parameters<typeof createTestWorld>[0] extends infer O
    ? O extends { listen?: infer L }
      ? L
      : never
    : never,
  journal: DeliveryJournal = createMemoryJournal({ now: () => clock.now() }),
) {
  const store = createMemoryConnectionStore();
  const world = await createTestWorld({
    slackOptions: { store, journal },
    listen: { maintainEveryMs: 0, ...listen },
  });
  clock.now = world.fake.now;
  await world.connect({ appId: "A1", userId: "UALICE", ownerId: "owner-alice", hears: everything });
  return { world, store, journal: journal as ReturnType<typeof createMemoryJournal> };
}

describe("two processes on one journal", () => {
  test("the old one stops clean: what it did not finish is given back and the new one reports it once", async () => {
    const gate = new Promise<void>(() => undefined);
    const { world, store, journal } = await sharedWorld({
      onMessage: () => gate,
      handlerTimeoutMs: 60_000,
    });
    const second = await secondProcess(world, { store, journal });
    world.fake.say({ channel: "CGEN1", user: "UCAROL", text: "in hand" });
    await tick(30);
    expect(journal.entries()).toHaveLength(1);
    // Alive and renewing: the new one does not touch it.
    await world.slack.listener.maintain();
    expect(await second.slack.listener.maintain()).toEqual({ recovered: 0 });
    expect(second.undelivered).toEqual([]);
    const stopped = await world.listening.stop({ timeoutMs: 20 });
    expect(stopped.unfinished).toBe(1);
    expect(await second.slack.listener.maintain()).toEqual({ recovered: 1 });
    expect(second.undelivered).toHaveLength(1);
    expect(second.undelivered[0]).toMatchObject({
      reason: "recovered",
      change: "created",
      identity: { channelId: "CGEN1" },
    });
    expect(JSON.stringify(second.undelivered)).not.toContain("in hand");
    expect(journal.entries()).toEqual([]);
    expect(await second.slack.listener.maintain()).toEqual({ recovered: 0 });
    await second.listening.stop();
  });

  test("the old one dies: nothing is reported before its lease ends, everything is reported once after it", async () => {
    const { world, store, journal } = await sharedWorld({
      // It never renews (maintenance is manual and never called again): a process that is gone.
      onMessage: () => new Promise<void>(() => undefined),
      handlerTimeoutMs: 60_000,
      journalLeaseMs: 30_000,
    });
    const second = await secondProcess(world, { store, journal }, { journalLeaseMs: 30_000 });
    world.fake.say({ channel: "CGEN1", user: "UCAROL", text: "one" });
    world.fake.say({ channel: "CGEN1", user: "UCAROL", text: "two" });
    await tick(30);
    expect(journal.entries()).toHaveLength(2);
    world.fake.advance(29_000);
    expect(await second.slack.listener.maintain()).toEqual({ recovered: 0 });
    world.fake.advance(2_000);
    expect(await second.slack.listener.maintain()).toEqual({ recovered: 2 });
    expect(second.undelivered.map((item) => item.reason)).toEqual(["recovered", "recovered"]);
    // The new one holds them now: a third round, a lease later, finds nothing it did not take itself.
    expect(journal.entries()).toEqual([]);
    expect(await second.slack.listener.maintain()).toEqual({ recovered: 0 });
  });

  test("the old one hangs on a handler but is alive: it keeps its lease, then reports the failure itself, and the new one adds nothing", async () => {
    const failed: string[] = [];
    const first: Undelivered[] = [];
    const { world, store, journal } = await sharedWorld({
      onMessage: () => new Promise<void>(() => undefined),
      handlerTimeoutMs: 40,
      handlerAbortGraceMs: 20,
      deliveryAttempts: 1,
      journalLeaseMs: 30_000,
      onDeliveryFailed: (id) => void failed.push(id),
      onUndelivered: (item) => void first.push(item),
    });
    const second = await secondProcess(world, { store, journal }, { journalLeaseMs: 30_000 });
    world.fake.say({ channel: "CGEN1", user: "UCAROL", text: "stuck" });
    await tick(10);
    for (let round = 0; round < 3; round++) {
      world.fake.advance(20_000);
      await world.slack.listener.maintain();
      expect(await second.slack.listener.maintain()).toEqual({ recovered: 0 });
    }
    await until(() => failed.length > 0);
    await world.settle();
    expect(failed).toHaveLength(1);
    expect(first.map((item) => item.reason)).toEqual(["error"]);
    expect(journal.entries()).toEqual([]);
    world.fake.advance(60_000);
    expect(await second.slack.listener.maintain()).toEqual({ recovered: 0 });
    expect(second.undelivered).toEqual([]);
  });
});

describe("a journal that is slow or down holds nobody up", () => {
  test("a record that never answers leaves the envelope unacknowledged and keeps no place", async () => {
    let hang = true;
    let calls = 0;
    const inner = createMemoryJournal();
    const journal: DeliveryJournal = {
      ...inner,
      record: (entry, leaseMs) => {
        calls += 1;
        return hang ? new Promise<void>(() => undefined) : inner.record(entry, leaseMs);
      },
    };
    const { world } = await sharedWorld(
      { journalTimeoutMs: 30, queueMax: 1, concurrency: 1 },
      journal,
    );
    for (let index = 0; index < 4; index++)
      world.fake.say({ channel: "CGEN1", user: "UCAROL", text: `hung ${index}` });
    // One of them reached the journal and hung; after the deadline it let go of its place.
    await until(() => calls >= 1);
    await tick(120);
    expect(world.delivered).toHaveLength(0);
    expect(world.fake.unacked()).toHaveLength(4);
    hang = false;
    // The queue holds one: what it could not take is sent again, as Slack does, until all four are in.
    for (let round = 0; round < 10 && world.delivered.length < 4; round++) {
      world.fake.redeliverUnacked();
      await world.settle();
      await tick(5);
    }
    expect(world.delivered.map((item) => item.message?.text).sort()).toEqual([
      "hung 0",
      "hung 1",
      "hung 2",
      "hung 3",
    ]);
    await world.stop();
  });

  test("a settle that never answers neither holds the slot nor loses the entry, which is settled when the journal is back", async () => {
    let broken = true;
    const inner = createMemoryJournal();
    const journal: DeliveryJournal = {
      ...inner,
      settle: (id) => (broken ? new Promise<void>(() => undefined) : inner.settle(id)),
    };
    const undelivered: Undelivered[] = [];
    const { world } = await sharedWorld(
      {
        journalTimeoutMs: 30,
        concurrency: 1,
        onUndelivered: (item) => void undelivered.push(item),
      },
      journal,
    );
    world.fake.say({ channel: "CGEN1", user: "UCAROL", text: "first" });
    world.fake.say({ channel: "CGEN1", user: "UCAROL", text: "second" });
    await until(() => world.delivered.length === 2);
    // Both delivered with one slot, though no settle ever answered.
    expect(world.delivered.map((item) => item.message?.text)).toEqual(["first", "second"]);
    await world.settle();
    expect(inner.entries()).toHaveLength(2);
    broken = false;
    await world.slack.listener.maintain();
    expect(inner.entries()).toEqual([]);
    // Delivered messages are not reported as lost.
    expect(undelivered).toEqual([]);
    await world.stop();
  });

  test("a record that fails does not lose the message: Slack sends it again and it is delivered once", async () => {
    let broken = true;
    const inner = createMemoryJournal();
    const journal: DeliveryJournal = {
      ...inner,
      record: async (entry, leaseMs) => {
        if (broken) throw new Error("journal down");
        return inner.record(entry, leaseMs);
      },
    };
    const { world } = await sharedWorld({}, journal);
    world.fake.say({ channel: "CGEN1", user: "UCAROL", text: "again" });
    await world.settle();
    expect(world.fake.unacked()).toHaveLength(1);
    broken = false;
    world.fake.redeliverUnacked();
    await world.settle();
    expect(world.delivered.filter((item) => item.message?.text === "again")).toHaveLength(1);
    await world.stop();
  });

  test("a journal that is down when the process starts does not stop it from starting", async () => {
    const inner = createMemoryJournal();
    const journal: DeliveryJournal = {
      ...inner,
      claimExpired: async () => {
        throw new Error("journal down");
      },
      lastFrame: async () => {
        throw new Error("journal down");
      },
    };
    const gaps: unknown[] = [];
    const { world } = await sharedWorld({ onGap: (gap) => void gaps.push(gap) }, journal);
    expect(world.logs.some((entry) => entry.event === "journal_claim_failed")).toBe(true);
    // The gap is not lost: it has no start, because the last frame could not be read.
    expect(gaps).toEqual([
      expect.objectContaining({ appId: "A1", from: null }),
      expect.objectContaining({ appId: "A2", from: null }),
    ]);
    await world.stop();
  });
});

describe("a handler that runs too long is not copied", () => {
  test("the next attempt waits for the first, which is told to stop, and every attempt carries the same id", async () => {
    const attempts: { attempt: number; id: string; aborted: boolean }[] = [];
    let running = 0;
    let most = 0;
    const { world } = await sharedWorld({
      handlerTimeoutMs: 30,
      handlerAbortGraceMs: 500,
      deliveryAttempts: 3,
      onMessage: async (message, { signal, attempt }) => {
        running += 1;
        most = Math.max(most, running);
        attempts.push({ attempt, id: message.deliveryId, aborted: false });
        try {
          if (attempt < 3) {
            // Stops when told to, a little after.
            await new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve()));
            await tick(10);
            throw new Error("aborted");
          }
        } finally {
          running -= 1;
        }
      },
    });
    world.fake.say({ channel: "CGEN1", user: "UCAROL", text: "slow" });
    await until(() => attempts.length >= 3 && running === 0, 4000);
    await world.settle();
    expect(attempts.map((item) => item.attempt)).toEqual([1, 2, 3]);
    expect(new Set(attempts.map((item) => item.id)).size).toBe(1);
    expect(most).toBe(1);
    await world.stop();
  });

  test("one that never stops is given up, keeps its place against the concurrency limit, and what waits behind it is given back", async () => {
    const failed: string[] = [];
    const told: Undelivered[] = [];
    let started = 0;
    const { world, journal } = await sharedWorld({
      onUndelivered: (item) => void told.push(item),
      handlerTimeoutMs: 20,
      handlerAbortGraceMs: 20,
      deliveryAttempts: 3,
      concurrency: 1,
      onDeliveryFailed: (id) => void failed.push(id),
      onMessage: () => {
        started += 1;
        return new Promise<void>(() => undefined);
      },
    });
    world.fake.say({ channel: "CGEN1", user: "UCAROL", text: "never ends" });
    world.fake.say({ channel: "CGEN1", user: "UCAROL", text: "behind it" });
    await until(() => failed.length >= 1);
    await tick(80);
    // Not started a second or third time: the stuck one still holds the only place.
    expect(started).toBe(1);
    expect(failed).toHaveLength(1);
    // The next message cannot start behind it: after a deadline it goes back to the project, once, and leaves the journal.
    await until(() => told.some((item) => item.reason === "handlers_stuck"));
    await world.settle();
    expect(told.filter((item) => item.reason === "handlers_stuck")).toHaveLength(1);
    expect(started).toBe(1);
    expect(journal.entries()).toEqual([]);
    await world.stop();
  });
});

describe("an entry this process still handles is not reported as lost by this process", () => {
  test("its lease ended because renewing failed, and its own upkeep leaves it alone", async () => {
    const inner = createMemoryJournal({ now: () => clock.now() });
    const journal: DeliveryJournal = {
      ...inner,
      renew: async () => {
        throw new Error("journal down");
      },
    };
    const undelivered: Undelivered[] = [];
    const { world } = await sharedWorld(
      {
        onMessage: () => new Promise<void>(() => undefined),
        handlerTimeoutMs: 60_000,
        journalLeaseMs: 30_000,
        onUndelivered: (item) => void undelivered.push(item),
      },
      journal,
    );
    world.fake.say({ channel: "CGEN1", user: "UCAROL", text: "still running" });
    await tick(30);
    world.fake.advance(40_000);
    expect(await world.slack.listener.maintain()).toEqual({ recovered: 0 });
    expect(undelivered).toEqual([]);
    expect(inner.entries()).toHaveLength(1);
    await world.listening.stop({ timeoutMs: 20 });
  });
});

describe("a callback of the project never ends the process", () => {
  test("a promise that rejects or never settles is a failure, not a crash, in every callback", async () => {
    const undelivered: Undelivered[] = [];
    const { world } = await sharedWorld({
      callbackTimeoutMs: 30,
      onUndelivered: async () => {
        throw new Error("the project's callback fails");
      },
      onAccessChanged: () => new Promise<void>(() => undefined),
      onGap: async () => {
        throw new Error("gap callback fails");
      },
      onDeliveryFailed: async () => {
        throw new Error("failed callback fails");
      },
      onMessage: async () => {
        throw new Error("handler fails");
      },
      deliveryAttempts: 1,
    });
    void undelivered;
    await world.connect({
      appId: "A1",
      userId: "UCAROL",
      ownerId: "owner-carol",
      hears: everything,
    });
    world.fake.say({ channel: "CGEN1", user: "UBOB", text: "fails everywhere" });
    world.fake.leaveWithEvent("GPRIV1", "UCAROL");
    await world.settle();
    await tick(100);
    expect(rejections).toEqual([]);
    await world.stop();
    expect(rejections).toEqual([]);
  });

  test("a callback that fails to take the notice keeps the entry, and the next upkeep tries it again", async () => {
    let taking = false;
    const received: Undelivered[] = [];
    const { world, journal } = await sharedWorld({
      deliveryAttempts: 1,
      onMessage: async () => {
        throw new Error("handler fails");
      },
      onUndelivered: (item) => {
        if (!taking) throw new Error("not yet");
        received.push(item);
      },
    });
    world.fake.say({ channel: "CGEN1", user: "UCAROL", text: "kept until told" });
    await world.settle();
    expect(received).toEqual([]);
    expect(journal.entries()).toHaveLength(1);
    taking = true;
    // The entry is this process's own until the lease ends, then it comes round again.
    world.fake.advance(31_000);
    await world.slack.listener.maintain();
    expect(received).toHaveLength(1);
    expect(journal.entries()).toEqual([]);
    await world.stop();
  });
});

describe("what Slack did not name is told by name only when it is a public conversation", () => {
  test("a public channel nobody listening is named for is reported, and a private one is told without its name", async () => {
    const undelivered: Undelivered[] = [];
    const world = await createTestWorld({
      listen: { onUndelivered: (item) => void undelivered.push(item) },
    });
    world.fake.addUser({ id: "UDAVE", teamId: "T1", name: "dave" });
    await world.connect({ appId: "A1", userId: "UDAVE", ownerId: "owner-dave", hears: everything });
    // Alice is named by Slack (she is in the channel) but hears only direct messages; Dave listens and is in no conversation.
    await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "owner-alice",
      hears: { kinds: ["im"] },
    });
    world.fake.say({ channel: "CGEN1", user: "UCAROL", text: "public, Dave is not named" });
    await world.settle();
    expect(undelivered).toEqual([
      expect.objectContaining({
        reason: "no_authorization_matches",
        connections: [{ connectionId: "A1:T1:UDAVE", ownerId: "owner-dave" }],
      }),
    ]);
    undelivered.length = 0;
    // Alice is in the private channel and hears only direct messages; Dave, who is not in it, is asked and cannot be placed: he is
    // told by connection, without the conversation.
    world.fake.say({ channel: "GPRIV1", user: "UCAROL", text: "private, Dave is not in it" });
    await world.settle();
    expect(undelivered).toEqual([
      {
        appId: "A1",
        teamId: "T1",
        change: "created",
        identity: null,
        connections: [{ connectionId: "A1:T1:UDAVE", ownerId: "owner-dave" }],
        reason: "membership_unverified",
      },
    ]);
    expect(JSON.stringify([undelivered, world.logs])).not.toContain("GPRIV1");
    await world.stop();
  });
});

describe("a gap says what it is", () => {
  test("a failed deletion or edit is reported with its kind", async () => {
    const undelivered: Undelivered[] = [];
    const { world, journal } = await sharedWorld({
      deliveryAttempts: 1,
      onMessage: async () => {
        throw new Error("handler fails");
      },
      onUndelivered: (item) => void undelivered.push(item),
    });
    const alice = await world.slack.session("A1:T1:UALICE", "owner-alice");
    const sent = await alice.send({ channel: "CGEN1", text: "to change" });
    await world.settle();
    await alice.edit({ channel: "CGEN1", ts: sent.ts, text: "changed" });
    await world.settle();
    await alice.remove({ channel: "CGEN1", ts: sent.ts });
    await world.settle();
    expect(undelivered.map((item) => item.change)).toEqual(["created", "edited", "deleted"]);
    expect(journal.entries()).toEqual([]);
    await world.stop();
  });
});

describe("who is in a private conversation is read when the message is decided", () => {
  /** `count` connected people who hear private channels, all in GPRIV1 and in GPRIV9. */
  async function crowd(count: number, options: Parameters<typeof createTestWorld>[0] = {}) {
    const world = await createTestWorld({ listen: { maintainEveryMs: 0 }, ...options });
    const ids: string[] = [];
    for (let index = 0; index < count; index++) {
      const id = `UP${String(index).padStart(2, "0")}`;
      world.fake.addUser({ id, teamId: "T1", name: id.toLowerCase() });
      world.fake.join("GPRIV1", id);
      ids.push(id);
    }
    world.fake.addConversation({
      id: "GPRIV9",
      teamId: "T1",
      kind: "private_channel",
      name: "second",
      members: [...ids, "UCAROL"],
    });
    for (const id of ids)
      await world.connect({ appId: "A1", userId: id, ownerId: `owner-${id}`, hears: everything });
    return { world, ids };
  }
  const callsBy = (world: TestWorld, from: number) => {
    const counts: Record<string, number> = {};
    for (const call of world.fake.calls().slice(from))
      counts[call.method] = (counts[call.method] ?? 0) + 1;
    return counts;
  };

  test("a message costs one read of the members: no authorization list, no read of the conversation, for 31 people in 2 channels", async () => {
    const { world, ids } = await crowd(31);
    for (const channel of ["GPRIV1", "GPRIV9", "GPRIV1", "GPRIV9"]) {
      const from = world.fake.calls().length;
      const delivered = world.delivered.length;
      world.fake.say({ channel, user: "UCAROL", text: "m" });
      await world.settle();
      expect(callsBy(world, from)).toEqual({ "conversations.members": 1 });
      expect(world.delivered).toHaveLength(delivered + 1);
      expect(world.delivered.at(-1)?.visibleTo).toHaveLength(ids.length);
    }
    await world.stop();
  });

  /** A second process on the same store and journal that hears of nothing by itself: events are handed to it by hand. */
  async function twoProcesses(options: { now?: () => number; wider?: boolean } = {}) {
    const store = createMemoryConnectionStore();
    const journal = createMemoryJournal();
    const world = await createTestWorld({
      overbroadAudience: options.wider === true,
      slackOptions: { store, journal },
      listen: { maintainEveryMs: 0 },
    });
    const got: string[][] = [];
    const second = await secondProcess(
      world,
      { store, journal },
      { onMessage: async (message) => void got.push(message.visibleTo) },
      options.now,
    );
    for (const id of ["UP01", "UP02"]) {
      world.fake.addUser({ id, teamId: "T1", name: id.toLowerCase() });
      world.fake.join("GPRIV1", id);
      await world.connect({ appId: "A1", userId: id, ownerId: `owner-${id}`, hears: everything });
    }
    let seen = world.fake.emitted().length;
    const feedSecond = async () => {
      for (const event of world.fake.emitted().slice(seen))
        await second.slack.listener.receive(event.appId, event.payload);
      seen = world.fake.emitted().length;
    };
    return { world, got, feedSecond };
  }

  test("somebody who left is not delivered the next message by a process that never heard of the leave", async () => {
    const { world, got, feedSecond } = await twoProcesses();
    world.fake.say({ channel: "GPRIV1", user: "UCAROL", text: "before" });
    await feedSecond();
    expect(got.at(-1)).toContain("A1:T1:UP02");
    // The leave event reaches the first process only.
    world.fake.leaveWithEvent("GPRIV1", "UP02");
    await world.settle();
    world.fake.say({ channel: "GPRIV1", user: "UCAROL", text: "after" });
    await feedSecond();
    expect(got.at(-1)).toEqual(["A1:T1:UP01"]);
    await world.stop();
  });

  test("a clock that goes back keeps nobody who left", async () => {
    let clock = 10_000_000;
    const { world, got, feedSecond } = await twoProcesses({ now: () => clock });
    world.fake.say({ channel: "GPRIV1", user: "UCAROL", text: "before" });
    await feedSecond();
    world.fake.leaveWithEvent("GPRIV1", "UP02");
    await world.settle();
    clock -= 3_600_000;
    clock += 600_000;
    world.fake.say({ channel: "GPRIV1", user: "UCAROL", text: "after" });
    await feedSecond();
    expect(got.at(-1)).toEqual(["A1:T1:UP01"]);
    await world.stop();
  });

  test("a person the event names first is only asked first: a stale hint is not believed", async () => {
    // Slack's list of who may see the event is wider than who is in the conversation, and names the person who left first.
    const { world, got, feedSecond } = await twoProcesses({ wider: true });
    world.fake.leaveWithEvent("GPRIV1", "UP01");
    await world.settle();
    world.fake.say({ channel: "GPRIV1", user: "UCAROL", text: "after" });
    const payload = world.fake.emitted().at(-1)?.payload as {
      authorizations: { user_id: string }[];
    };
    expect(payload.authorizations[0]?.user_id).toBe("UP01");
    await feedSecond();
    expect(got.at(-1)).toEqual(["A1:T1:UP02"]);
    await world.stop();
  });

  test("an entry taken over names the conversation only to who is in it", async () => {
    const undelivered: Undelivered[] = [];
    const journal = createMemoryJournal();
    const world = await createTestWorld({
      slackOptions: { journal },
      listen: { maintainEveryMs: 0, onUndelivered: (item) => void undelivered.push(item) },
    });
    for (const id of ["UP02", "UP03"]) {
      world.fake.addUser({ id, teamId: "T1", name: id.toLowerCase() });
      world.fake.join("GPRIV1", id);
      await world.connect({ appId: "A1", userId: id, ownerId: `owner-${id}`, hears: everything });
    }
    world.fake.leaveWithEvent("GPRIV1", "UP02");
    await world.settle();
    await journal.record(
      {
        id: "gone-1",
        appId: "A1",
        teamId: "T1",
        channelId: "GPRIV1",
        ts: "1700000000.000100",
        eventId: null,
        change: "created",
        kind: "private_channel",
        connectionIds: ["A1:T1:UP02", "A1:T1:UP03"],
        instance: "gone",
      },
      0,
    );
    await world.slack.listener.maintain();
    expect(undelivered).toEqual([
      {
        appId: "A1",
        teamId: "T1",
        change: "created",
        identity: { channelId: "GPRIV1", ts: "1700000000.000100" },
        connections: [{ connectionId: "A1:T1:UP03", ownerId: "owner-UP03" }],
        reason: "recovered",
      },
    ]);
    await world.stop();
  });
});

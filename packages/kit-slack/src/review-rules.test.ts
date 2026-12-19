// What the review of the second round found: each test here was a reproduced failure. A retry never undoes what the owner decided,
// a store or a callback that hangs or throws at once never freezes a message, a handler that ran too long is not started again by a
// repeat, a notice reaches only who still listens, and a read judges the owner's decision again at its end.
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { Undelivered } from "./listener.ts";
import { createMemoryConnectionStore, createMemoryJournal } from "./memory.ts";
import { createTestWorld, type FakeSlack, type TestWorld } from "./testing.ts";
import type { ConnectionStore, DeliveryJournal } from "./types.ts";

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

async function aliceWorld(options: Parameters<typeof createTestWorld>[0] = {}) {
  const world = await createTestWorld({
    ...options,
    listen: { maintainEveryMs: 0, ...options.listen },
  });
  const alice = await world.connect({
    appId: "A1",
    userId: "UALICE",
    ownerId: "owner-alice",
    hears: everything,
  });
  return { world, alice };
}

describe("a retry never undoes what the owner decided", () => {
  test("a connection paused or a channel excluded while an attempt ran is not handed the message again", async () => {
    for (const change of ["pause", "exclude"] as const) {
      const seen: { attempt: number; visibleTo: string[] }[] = [];
      const failed: string[] = [];
      const undelivered: Undelivered[] = [];
      let world!: TestWorld;
      let aliceId = "";
      ({ world } = await aliceWorld({
        listen: {
          deliveryAttempts: 3,
          onDeliveryFailed: (id) => void failed.push(id),
          onUndelivered: (item) => void undelivered.push(item),
          onMessage: async (message, { attempt }) => {
            seen.push({ attempt, visibleTo: message.visibleTo });
            if (attempt === 1) {
              if (change === "pause") await world.slack.connections.pause(aliceId, "owner-alice");
              else
                await world.slack.connections.setListening(aliceId, "owner-alice", {
                  kinds: ["public_channel"],
                  excludeChannels: ["CGEN1"],
                });
              throw new Error("the handler fails once");
            }
          },
        },
      }));
      aliceId = "A1:T1:UALICE";
      world.fake.say({ channel: "CGEN1", user: "UCAROL", text: "retry" });
      await world.settle();
      await tick(150);
      expect(seen.map((item) => item.attempt)).toEqual([1]);
      expect(failed).toEqual([]);
      expect(undelivered).toEqual([]);
      await world.stop();
    }
  });

  test("when somebody of the audience stays, a retry carries only the ones who still may have it", async () => {
    const seen: string[][] = [];
    let world!: TestWorld;
    ({ world } = await aliceWorld({
      listen: {
        deliveryAttempts: 2,
        onMessage: async (message, { attempt }) => {
          seen.push(message.visibleTo);
          if (attempt === 1) {
            await world.slack.connections.pause("A1:T1:UALICE", "owner-alice");
            throw new Error("fails once");
          }
        },
      },
    }));
    await world.connect({ appId: "A1", userId: "UBOB", ownerId: "owner-bob", hears: everything });
    world.fake.say({ channel: "CGEN1", user: "UCAROL", text: "two listen" });
    await until(() => seen.length >= 2);
    expect(seen).toEqual([["A1:T1:UALICE", "A1:T1:UBOB"], ["A1:T1:UBOB"]].map((ids) => ids.sort()));
    await world.stop();
  });
});

describe("a store or a callback that hangs or throws at once freezes nothing", () => {
  test("a dedupe store that never answers fails that message, tells the project, and the next one goes through", async () => {
    let hang = true;
    const undelivered: Undelivered[] = [];
    const { world } = await aliceWorld({
      listen: {
        journalTimeoutMs: 40,
        concurrency: 1,
        onUndelivered: (item) => void undelivered.push(item),
        dedupe: {
          claim: async () => (hang ? new Promise<boolean>(() => undefined) : true),
          release: async () => undefined,
        },
      },
    });
    world.fake.say({ channel: "CGEN1", user: "UCAROL", text: "first" });
    await until(() => undelivered.length === 1);
    expect(undelivered[0]).toMatchObject({ reason: "error", identity: { channelId: "CGEN1" } });
    hang = false;
    world.fake.say({ channel: "CGEN1", user: "UCAROL", text: "second" });
    await until(() => world.delivered.length === 1);
    expect(world.delivered.map((item) => item.message?.text)).toEqual(["second"]);
    await world.stop();
  });

  test("a connection store that stops answering while a message is handled is told by connection and never by conversation", async () => {
    const inner = createMemoryConnectionStore();
    let hang = false;
    let reads = 0;
    const store: ConnectionStore = {
      ...inner,
      get: (id) => (hang ? new Promise(() => undefined) : inner.get(id)),
      listByTeam: async (appId, teamId) => {
        reads += 1;
        // The envelope is taken, and the store hangs from the next question on.
        if (reads > 1) hang = true;
        return hang && reads > 1 ? new Promise(() => undefined) : inner.listByTeam(appId, teamId);
      },
    };
    const undelivered: Undelivered[] = [];
    const { world } = await aliceWorld({
      slackOptions: { store },
      listen: { journalTimeoutMs: 40, onUndelivered: (item) => void undelivered.push(item) },
    });
    reads = 0;
    hang = false;
    world.fake.say({ channel: "GPRIV1", user: "UCAROL", text: "store hangs" });
    await until(() => undelivered.length === 1);
    expect(undelivered[0]).toMatchObject({ reason: "error", identity: null });
    expect(undelivered[0]?.connectionIds).toEqual(["A1:T1:UALICE"]);
    await world.stop();
  });

  test("a journal that throws at once, in renew, record, claim or release, is a failure and not an exception", async () => {
    const inner = createMemoryJournal();
    const throwing: DeliveryJournal = {
      ...inner,
      renew: () => {
        throw new Error("renew throws at once");
      },
      claimExpired: () => {
        throw new Error("claim throws at once");
      },
      release: () => {
        throw new Error("release throws at once");
      },
      saveLastFrame: () => {
        throw new Error("saveLastFrame throws at once");
      },
    };
    const { world } = await aliceWorld({
      slackOptions: { journal: throwing },
      listen: { onMessage: () => new Promise<void>(() => undefined), handlerTimeoutMs: 60_000 },
    });
    world.fake.say({ channel: "CGEN1", user: "UCAROL", text: "in hand" });
    await tick(30);
    await expect(world.slack.listener.maintain()).resolves.toEqual({ recovered: 0 });
    await expect(world.listening.stop({ timeoutMs: 20 })).resolves.toMatchObject({
      unfinished: 1,
    });
    await tick(30);
    expect(rejections).toEqual([]);
    const record = {
      ...inner,
      record: () => {
        throw new Error("record throws at once");
      },
    };
    const second = await aliceWorld({ slackOptions: { journal: record } });
    second.world.fake.say({ channel: "CGEN1", user: "UCAROL", text: "not taken" });
    await second.world.settle();
    expect(second.world.fake.unacked()).toHaveLength(1);
    await second.world.stop();
  });

  test("an upkeep that is busy telling the project does not let the lease of what is in hand run out", async () => {
    const inner = createMemoryJournal();
    const renews: number[] = [];
    const journal: DeliveryJournal = {
      ...inner,
      renew: async (instance, ids, until) => {
        renews.push(Date.now());
        return inner.renew(instance, ids, until);
      },
    };
    const { world } = await aliceWorld({
      slackOptions: { journal },
      listen: {
        maintainEveryMs: 40,
        journalLeaseMs: 30_000,
        callbackTimeoutMs: 2_000,
        onMessage: () => new Promise<void>(() => undefined),
        handlerTimeoutMs: 60_000,
        onUndelivered: () => tick(500),
      },
    });
    world.fake.say({ channel: "CGEN1", user: "UCAROL", text: "stays in hand" });
    await tick(30);
    // Something an earlier process left, which makes the upkeep spend half a second telling the project.
    await journal.record({
      id: "left",
      appId: "A1",
      teamId: "T1",
      channelId: "CGEN1",
      ts: "1700000000.000100",
      eventId: null,
      change: "created",
      kind: "public_channel",
      connectionIds: ["A1:T1:UALICE"],
      instance: "gone",
      leaseUntil: 0,
      recordedAt: 1,
    });
    renews.length = 0;
    await tick(700);
    const gaps = renews.slice(1).map((at, index) => at - (renews[index] ?? at));
    expect(renews.length).toBeGreaterThan(5);
    expect(Math.max(...gaps)).toBeLessThan(300);
    await world.listening.stop({ timeoutMs: 20 });
  });
});

describe("a handler that was given up is not started again by a repeat", () => {
  test("the same event arriving while the abandoned handler still runs is taken as a duplicate", async () => {
    let started = 0;
    const { world } = await aliceWorld({
      listen: {
        handlerTimeoutMs: 20,
        handlerAbortGraceMs: 20,
        deliveryAttempts: 1,
        onMessage: () => {
          started += 1;
          return new Promise<void>(() => undefined);
        },
      },
    });
    world.fake.say({ channel: "CGEN1", user: "UCAROL", text: "slow forever" });
    await until(() => started === 1);
    await tick(120);
    const payload = world.fake.emitted().at(-1)?.payload;
    expect(await world.slack.listener.accept("A1", payload)).toBe(true);
    await tick(60);
    expect(started).toBe(1);
    await world.listening.stop({ timeoutMs: 20 });
  });
});

describe("a notice reaches only who still listens", () => {
  test("a connection that paused, or excluded the channel, after the process left the entry is not told", async () => {
    const undelivered: Undelivered[] = [];
    const journal = createMemoryJournal();
    const { world, alice } = await aliceWorld({
      slackOptions: { journal },
      listen: { onUndelivered: (item) => void undelivered.push(item) },
    });
    const bob = await world.connect({
      appId: "A1",
      userId: "UBOB",
      ownerId: "owner-bob",
      hears: everything,
    });
    const left = (id: string, channelId: string) =>
      journal.record({
        id,
        appId: "A1",
        teamId: "T1",
        channelId,
        ts: "1700000000.000100",
        eventId: null,
        change: "created",
        kind: channelId.startsWith("G") ? "private_channel" : "public_channel",
        connectionIds: [alice.id, bob.id],
        instance: "gone",
        leaseUntil: 0,
        recordedAt: 1,
      });
    await world.slack.connections.pause(alice.id, "owner-alice");
    await world.slack.connections.setListening(bob.id, "owner-bob", {
      kinds: ["public_channel", "private_channel"],
      excludeChannels: ["CGEN1"],
    });
    await left("public", "CGEN1");
    await left("private", "GPRIV1");
    await world.slack.listener.maintain();
    // Alice is paused and Bob excluded the public channel: nobody is told about it. Bob is not in the private one: nor is he.
    expect(undelivered).toEqual([]);
    expect(journal.entries()).toEqual([]);
    await world.stop();
  });
});

describe("a read judges the owner's decision again at its end", () => {
  async function watched(
    onCall: (url: string) => Promise<void>,
    options: Parameters<typeof createTestWorld>[0] = {},
  ) {
    let fake: FakeSlack | null = null;
    const world = await createTestWorld({
      ...options,
      onFake: (created) => void (fake = created),
      slackOptions: {
        fetch: async (url, init) => {
          await onCall(String(url));
          return (fake as FakeSlack).fetch(url, init);
        },
      },
    });
    return world;
  }

  test("a channel excluded while a file downloads is refused", async () => {
    let exclude: (() => Promise<unknown>) | null = null;
    const world = await watched(async (url) => {
      if (!url.includes("/api/") && exclude) {
        const run = exclude;
        exclude = null;
        await run();
      }
    });
    const carol = await world.connect({
      appId: "A1",
      userId: "UCAROL",
      ownerId: "owner-carol",
      hears: { kinds: ["private_channel"] },
    });
    const session = await world.slack.session(carol.id, "owner-carol");
    const { fileId } = await session.upload({
      filename: "a.txt",
      bytes: new Uint8Array([1, 2]),
      channel: "GPRIV1",
    });
    exclude = () =>
      world.slack.connections.setListening(carol.id, "owner-carol", {
        kinds: ["private_channel"],
        excludeChannels: ["GPRIV1"],
      });
    await expect(session.download(fileId)).rejects.toMatchObject({ kind: "forbidden" });
    await world.stop();
  });

  test("a pause while the guests of a conversation are looked up ends the lookup", async () => {
    let pause: (() => Promise<unknown>) | null = null;
    let afterPause = 0;
    let paused = false;
    const world = await watched(async (url) => {
      if (paused && url.includes("/api/")) afterPause += 1;
      if (url.includes("conversations.members") && pause) {
        const run = pause;
        pause = null;
        await run();
        paused = true;
      }
    });
    const alice = await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "owner-alice",
      hears: everything,
    });
    const session = await world.slack.session(alice.id, "owner-alice");
    pause = () => world.slack.connections.pause(alice.id, "owner-alice");
    await expect(session.conversation("CGEN1", { checkGuests: true })).rejects.toMatchObject({
      kind: "forbidden",
    });
    // The one call that was in flight when the pause came is the last one.
    expect(afterPause).toBeLessThanOrEqual(1);
    await world.stop();
  });

  test("direct peers reduced between two pages end the read", async () => {
    let change: (() => Promise<unknown>) | null = null;
    const world = await watched(
      async (url) => {
        if (url.includes("conversations.history") && change) {
          const run = change;
          change = null;
          await run();
        }
      },
      { historyPageMax: 1 },
    );
    const alice = await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "owner-alice",
      hears: { kinds: ["mpim"], directPeers: ["UBOB", "UCAROL"] },
    });
    for (let index = 0; index < 4; index++)
      world.fake.backdate({ channel: "MPAC1", user: "UBOB", text: `m${index}` });
    const session = await world.slack.session(alice.id, "owner-alice");
    change = () =>
      world.slack.connections.setListening(alice.id, "owner-alice", {
        kinds: ["mpim"],
        directPeers: ["UBOB"],
      });
    await expect(session.read("MPAC1")).rejects.toMatchObject({ kind: "forbidden" });
    await world.stop();
  });
});

describe("tokens Slack just rotated are not lost to one failure of the store", () => {
  test("a credentials store that fails once while saving the refresh still ends with working tokens", async () => {
    const inner = createMemoryConnectionStore();
    let failures = 1;
    const store: ConnectionStore = {
      ...inner,
      saveCredentials: async (id, credentials, expected) => {
        if (expected !== null && failures > 0) {
          failures -= 1;
          throw new Error("database blip");
        }
        return inner.saveCredentials(id, credentials, expected);
      },
    };
    const world = await createTestWorld({ rotation: true, slackOptions: { store } });
    const alice = await world.connect({ appId: "A1", userId: "UALICE", ownerId: "owner-alice" });
    const session = await world.slack.session(alice.id, "owner-alice");
    world.fake.advance(12 * 60 * 60_000);
    await expect(session.conversation("CGEN1")).resolves.toMatchObject({ id: "CGEN1" });
    expect((await world.slack.connections.get(alice.id, "owner-alice")).status).toBe("active");
    await world.stop();
  });
});

describe("the upkeep and the callbacks answer within a deadline", () => {
  test("a claim that never answers does not freeze the upkeep, and two upkeeps at once make one claim", async () => {
    const inner = createMemoryJournal();
    let claims = 0;
    const journal: DeliveryJournal = {
      ...inner,
      claimExpired: () => {
        claims += 1;
        return new Promise(() => undefined);
      },
    };
    const { world } = await aliceWorld({
      slackOptions: { journal },
      listen: { journalTimeoutMs: 40 },
    });
    claims = 0;
    const both = await Promise.all([
      world.slack.listener.maintain(),
      world.slack.listener.maintain(),
    ]);
    expect(both).toEqual([{ recovered: 0 }, { recovered: 0 }]);
    expect(claims).toBe(1);
    // It is free again: the next upkeep asks again.
    await world.slack.listener.maintain();
    expect(claims).toBe(2);
    await world.stop();
  });

  test("a callback that never answers is a failure after its deadline: the next message is not held behind it", async () => {
    const handled: string[] = [];
    const { world } = await aliceWorld({
      listen: {
        callbackTimeoutMs: 40,
        concurrency: 1,
        deliveryAttempts: 1,
        onUndelivered: () => new Promise<void>(() => undefined),
        onMessage: async (message) => {
          if (message.message?.text === "first") throw new Error("handler fails");
          handled.push(message.message?.text ?? "");
        },
      },
    });
    world.fake.say({ channel: "CGEN1", user: "UCAROL", text: "first" });
    world.fake.say({ channel: "CGEN1", user: "UCAROL", text: "second" });
    await until(() => handled.length === 1);
    expect(handled).toEqual(["second"]);
    await world.stop();
  });

  test("a notice the project could not take keeps what was left by a process that is gone", async () => {
    let taking = false;
    const received: Undelivered[] = [];
    const journal = createMemoryJournal();
    const { world, alice } = await aliceWorld({
      slackOptions: { journal },
      listen: {
        onUndelivered: (item) => {
          if (!taking) throw new Error("not yet");
          received.push(item);
        },
      },
    });
    await journal.record({
      id: "left",
      appId: "A1",
      teamId: "T1",
      channelId: "CGEN1",
      ts: "1700000000.000100",
      eventId: null,
      change: "deleted",
      kind: "public_channel",
      connectionIds: [alice.id],
      instance: "gone",
      leaseUntil: 0,
      recordedAt: 1,
    });
    expect(await world.slack.listener.maintain()).toEqual({ recovered: 0 });
    expect(journal.entries()).toHaveLength(1);
    taking = true;
    world.fake.advance(31_000);
    expect(await world.slack.listener.maintain()).toEqual({ recovered: 1 });
    expect(received).toMatchObject([{ change: "deleted", reason: "recovered" }]);
    expect(journal.entries()).toEqual([]);
    await world.stop();
  });

  test("a record that lands after its deadline does not leave an entry nobody owns", async () => {
    const inner = createMemoryJournal();
    const settled: string[] = [];
    const journal: DeliveryJournal = {
      ...inner,
      record: async (entry) => {
        await tick(80);
        return inner.record(entry);
      },
      settle: async (id) => {
        settled.push(id);
        return inner.settle(id);
      },
    };
    const { world } = await aliceWorld({
      slackOptions: { journal },
      listen: { journalTimeoutMs: 30 },
    });
    world.fake.say({ channel: "CGEN1", user: "UCAROL", text: "late write" });
    await world.settle();
    await tick(200);
    expect(world.fake.unacked()).toHaveLength(1);
    expect(inner.entries()).toEqual([]);
    // Taken off at the deadline and once more when the write landed.
    expect(settled).toHaveLength(2);
    await world.stop();
  });
});

describe("an event Slack must send again is not acknowledged", () => {
  test("a project that cannot take the news of a loss of access gets it again", async () => {
    let failing = true;
    const changes: string[] = [];
    const { world } = await aliceWorld({
      listen: {
        onAccessChanged: (change) => {
          if (failing) throw new Error("not yet");
          changes.push(change.reason);
        },
      },
    });
    world.fake.leaveWithEvent("GPRIV1", "UALICE");
    await world.settle();
    expect(changes).toEqual([]);
    expect(world.fake.unacked()).toHaveLength(1);
    failing = false;
    world.fake.redeliverUnacked();
    await world.settle();
    expect(changes).toEqual(["member_left"]);
    expect(world.fake.unacked()).toEqual([]);
    await world.stop();
  });
});

describe("what the kit does not know it does not assume", () => {
  test("a conversation whose kind neither the event nor Slack gives is not taken for a public one", async () => {
    const { world } = await aliceWorld({ listen: { membershipCacheMs: 0 } });
    world.fake.say({ channel: "GPRIV1", user: "UCAROL", text: "kind lost" });
    await world.settle();
    world.delivered.length = 0;
    const payload = structuredClone(world.fake.emitted().at(-1)?.payload) as {
      event_id: string;
      event: Record<string, unknown>;
    };
    delete payload.event.channel_type;
    payload.event_id = "EvOther";
    payload.event.ts = "1.000001";
    world.fake.failNext({ method: "conversations.info", status: 500, times: 50 });
    expect(await world.slack.listener.receive("A1", payload)).toEqual({
      status: "dropped",
      reason: "kind_unknown",
    });
    expect(world.delivered).toEqual([]);
    await world.stop();
  });

  test("a full page of the list of who may see an event, with no continuation, is not taken for the whole list", async () => {
    const { fetchAuthorizations } = await import("./audience.ts");
    const transport = {
      call: async () => ({
        ok: true,
        authorizations: Array.from({ length: 100 }, (_, index) => ({
          team_id: "T1",
          user_id: `U${index}`,
          is_bot: false,
        })),
      }),
    } as unknown as Parameters<typeof fetchAuthorizations>[0];
    const app = { appId: "A1", teamId: "T1", clientId: "c", clientSecret: "s", appToken: "xapp-1" };
    expect(await fetchAuthorizations(transport, app, "ctx")).toEqual({
      complete: false,
      reason: "full_page_without_continuation",
    });
  });
});

describe("a person who left is not remembered as a member", () => {
  test("with a list that names everybody, the next message does not reach the one who left", async () => {
    const world = await createTestWorld({ overbroadAudience: true });
    const ids: string[] = [];
    for (const id of ["UP01", "UP02"]) {
      world.fake.addUser({ id, teamId: "T1", name: id.toLowerCase() });
      world.fake.join("GPRIV1", id);
      ids.push(
        (await world.connect({ appId: "A1", userId: id, ownerId: `o-${id}`, hears: everything }))
          .id,
      );
    }
    world.fake.say({ channel: "GPRIV1", user: "UCAROL", text: "before" });
    await world.settle();
    expect(world.delivered.at(-1)?.visibleTo.sort()).toEqual([...ids].sort());
    world.fake.leaveWithEvent("GPRIV1", "UP02");
    await world.settle();
    world.fake.say({ channel: "GPRIV1", user: "UCAROL", text: "after" });
    await world.settle();
    expect(world.delivered.at(-1)?.visibleTo).toEqual(["A1:T1:UP01"]);
    await world.stop();
  });

  test("an answer that was asked for before the person left is not kept after it", async () => {
    const { createExpiringCache } = await import("./cache.ts");
    const cache = createExpiringCache<string>({ ttlMs: 60_000, now: () => 0 });
    let release: (value: string) => void = () => undefined;
    const slow = new Promise<string>((resolve) => (release = resolve));
    const first = cache.get(
      "C1",
      "conn",
      () => slow,
      () => true,
    );
    cache.forget("C1", ["conn"]);
    release("member");
    expect(await first).toBe("member");
    let asked = 0;
    await cache.get(
      "C1",
      "conn",
      async () => ((asked += 1), "member"),
      () => true,
    );
    expect(asked).toBe(1);
  });
});

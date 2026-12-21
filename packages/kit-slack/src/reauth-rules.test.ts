// A token that stopped working is told, not silenced: whoever was listening gets a notice that never names the conversation, and the
// project hears once that the connection needs the person to connect again. A pause is the owner's decision: it stays silent.
import { describe, expect, test } from "bun:test";
import type { ConnectionLostReason, Undelivered } from "./listener.ts";
import { createMemoryConnectionStore, createMemoryJournal } from "./memory.ts";
import { patchConnection } from "./patch.ts";
import { createTestWorld, type FakeSlack } from "./testing.ts";

const tick = (ms = 0) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const everything = { kinds: ["public_channel", "private_channel", "im", "mpim"] } as const;

async function until(condition: () => boolean, ms = 4000) {
  const end = Date.now() + ms;
  while (!condition() && Date.now() < end) await tick(2);
}

async function worldOf(options: { rotation?: boolean; people: readonly string[] }) {
  const undelivered: Undelivered[] = [];
  const lost: string[] = [];
  const world = await createTestWorld({
    ...(options.rotation ? { rotation: true } : {}),
    listen: {
      maintainEveryMs: 0,
      onUndelivered: (item) => void undelivered.push(item),
      onConnectionLost: (connection, reason: ConnectionLostReason) =>
        void lost.push(`${connection.id}:${reason}`),
    },
  });
  for (const person of options.people)
    await world.connect({
      appId: "A1",
      userId: person,
      ownerId: `owner-${person}`,
      hears: everything,
    });
  return { world, undelivered, lost };
}

describe("a token that stops working while a message is decided", () => {
  test("the person is told without the conversation, the project hears once, and the connection is kept", async () => {
    const { world, undelivered, lost } = await worldOf({ people: ["UALICE"] });
    world.fake.failNext({ method: "conversations.members", error: "invalid_auth", times: 10 });
    for (const text of ["one", "two", "three"])
      world.fake.say({ channel: "GPRIV1", user: "UCAROL", text });
    await until(() => undelivered.length >= 3);
    await world.settle();
    expect(world.delivered).toEqual([]);
    expect(undelivered.length).toBeGreaterThanOrEqual(3);
    for (const notice of undelivered) {
      expect(notice.identity).toBeNull();
      expect(notice.connections).toEqual([
        { connectionId: "A1:T1:UALICE", ownerId: "owner-UALICE" },
      ]);
    }
    // Never the conversation, nor a message of it.
    expect(JSON.stringify(undelivered)).not.toContain("GPRIV1");
    expect(lost).toEqual(["A1:T1:UALICE:needs_reauth"]);
    const kept = await world.slack.connections.listByOwner("owner-UALICE");
    expect(kept.map((connection) => connection.status)).toEqual(["needs_reauth"]);
    await world.stop();
  });

  test("another person who is in the conversation answers, and the one whose token died is told", async () => {
    const { world, undelivered, lost } = await worldOf({ people: ["UALICE", "UCAROL"] });
    world.fake.failNext({ method: "conversations.members", error: "invalid_auth", times: 1 });
    world.fake.say({ channel: "GPRIV1", user: "UCAROL", text: "heard by one" });
    await until(() => world.delivered.length >= 1 && undelivered.length >= 1);
    expect(world.delivered).toHaveLength(1);
    expect(lost).toHaveLength(1);
    const dead = (lost[0] as string).replace(":needs_reauth", "");
    const other = ["A1:T1:UALICE", "A1:T1:UCAROL"].find((id) => id !== dead);
    expect(world.delivered[0]?.visibleTo).toEqual([other as string]);
    expect(undelivered).toHaveLength(1);
    expect(undelivered[0]?.identity).toBeNull();
    expect(undelivered[0]?.connections.map((item) => item.connectionId)).toEqual([dead]);
    await world.stop();
  });

  test("an expired token is refreshed first: the message is delivered and nothing is told", async () => {
    const { world, undelivered, lost } = await worldOf({ rotation: true, people: ["UALICE"] });
    world.fake.failNext({ method: "conversations.members", error: "token_expired", times: 1 });
    world.fake.say({ channel: "GPRIV1", user: "UCAROL", text: "after the refresh" });
    await until(() => world.delivered.length >= 1);
    expect(world.delivered).toHaveLength(1);
    expect(undelivered).toEqual([]);
    expect(lost).toEqual([]);
    const [connection] = await world.slack.connections.listByOwner("owner-UALICE");
    expect(connection?.status).toBe("active");
    await world.stop();
  });

  test("a project that could not take the notice is told again at the upkeep, and not once it took it", async () => {
    let taking = false;
    const calls: string[] = [];
    const world = await createTestWorld({
      listen: {
        maintainEveryMs: 0,
        onConnectionLost: (connection) => {
          calls.push(connection.id);
          if (!taking) throw new Error("project down");
        },
      },
    });
    await world.connect({ appId: "A1", userId: "UALICE", ownerId: "o-a", hears: everything });
    world.fake.failNext({ method: "conversations.members", error: "invalid_auth", times: 10 });
    world.fake.say({ channel: "GPRIV1", user: "UCAROL", text: "token is dead" });
    await until(() => calls.length === 1);
    await world.settle();
    await world.slack.listener.maintain();
    expect(calls.length).toBeGreaterThan(1);
    taking = true;
    await world.slack.listener.maintain();
    const taken = calls.length;
    await world.slack.listener.maintain();
    await world.slack.listener.maintain();
    expect(calls).toHaveLength(taken);
    await world.stop();
  });

  test("a connection lifted by a late refresh that stops working again is told again", async () => {
    const store = createMemoryConnectionStore();
    const lost: string[] = [];
    const world = await createTestWorld({
      slackOptions: { store },
      listen: {
        maintainEveryMs: 0,
        onConnectionLost: (connection) => void lost.push(connection.id),
      },
    });
    const alice = await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "o",
      hears: everything,
    });
    const loseIt = async (text: string) => {
      world.fake.failNext({ method: "conversations.members", error: "invalid_auth", times: 1 });
      world.fake.say({ channel: "GPRIV1", user: "UCAROL", text });
      await world.settle();
    };
    await loseIt("one");
    await until(() => lost.length === 1);
    await world.slack.listener.maintain();
    expect(lost).toEqual([alice.id]);
    // The tokens were fine after all, and the connection works again (what a late refresh does).
    await patchConnection(store, alice.id, (current) => ({ ...current, status: "active" }));
    await world.slack.listener.maintain();
    await loseIt("two");
    await until(() => lost.length === 2);
    expect(lost).toEqual([alice.id, alice.id]);
    await world.stop();
  });

  test("a connection whose token died between the attempts of a delivery is told once for the message", async () => {
    const store = createMemoryConnectionStore();
    const undelivered: Undelivered[] = [];
    let attempts = 0;
    const world = await createTestWorld({
      slackOptions: { store },
      listen: {
        maintainEveryMs: 0,
        deliveryAttempts: 3,
        onUndelivered: (item) => void undelivered.push(item),
        onMessage: async () => {
          attempts += 1;
          if (attempts === 1)
            await patchConnection(store, "A1:T1:UALICE", (current) => ({
              ...current,
              status: "needs_reauth",
            }));
          throw new Error("handler failed");
        },
      },
    });
    await world.connect({ appId: "A1", userId: "UALICE", ownerId: "o", hears: everything });
    await world.connect({ appId: "A1", userId: "UCAROL", ownerId: "c", hears: everything });
    world.fake.say({ channel: "CGEN1", user: "UBOB", text: "tried again" });
    await until(() => attempts >= 3);
    await world.settle();
    expect(attempts).toBeGreaterThanOrEqual(3);
    expect(undelivered.filter((item) => item.reason === "membership_unverified")).toHaveLength(1);
    await world.stop();
  });

  test("a pause is the owner's decision: it stays paused and nobody is told", async () => {
    let offline = false;
    let fake: FakeSlack | undefined;
    const lost: string[] = [];
    const world = await createTestWorld({
      onFake: (created) => void (fake = created),
      slackOptions: {
        fetch: async (url, init) => {
          if (offline && String(url).includes("auth.test")) throw new Error("network down");
          return (fake as FakeSlack).fetch(url, init);
        },
      },
      listen: { onConnectionLost: (connection) => void lost.push(connection.id) },
    });
    const alice = await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "owner-alice",
      hears: everything,
    });
    await world.slack.connections.pause(alice.id, "owner-alice");
    offline = true;
    world.fake.claimRevoked("A1", "UALICE");
    await world.settle();
    expect(lost).toEqual([]);
    expect((await world.slack.connections.get(alice.id, "owner-alice")).status).toBe("paused");
    await world.stop();
  });
});

describe("a message whose only listener has a token that stopped working", () => {
  test("is kept in the journal, so the notice that failed is told again", async () => {
    const journal = createMemoryJournal();
    const notices: Undelivered[] = [];
    let attempts = 0;
    const world = await createTestWorld({
      slackOptions: { journal },
      listen: {
        maintainEveryMs: 100,
        journalLeaseMs: 300,
        onUndelivered: (notice) => {
          attempts += 1;
          if (attempts === 1) throw new Error("the project is down for a moment");
          notices.push(notice);
        },
      },
    });
    const alice = await world.connect({ appId: "A1", userId: "UALICE", ownerId: "oa" });
    await world.connect({ appId: "A1", userId: "UCAROL", ownerId: "oc", hears: { kinds: [] } });
    const session = await world.slack.session(alice.id, "oa");
    world.fake.revokeTokensSilently("A1", "UALICE");
    await session.send({ channel: "CGEN1", text: "x" }).catch(() => undefined);
    expect((await world.slack.connections.get(alice.id, "oa")).status).toBe("needs_reauth");
    world.fake.say({ channel: "GPRIV1", user: "UCAROL", text: "for alice" });
    await until(() => notices.length > 0, 6000);
    expect(notices.map((notice) => notice.connections.map((c) => c.connectionId))).toEqual([
      [alice.id],
    ]);
    await world.stop();
  });
});

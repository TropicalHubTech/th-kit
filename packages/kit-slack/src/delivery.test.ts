// What the project receives and when: acknowledged at once, at least once, deduplicated, in whatever order Slack sent it, and the
// socket that carries it: reconnection, refresh, the end of Socket Mode.
import { describe, expect, test } from "bun:test";
import { createMemoryConnectionStore } from "./memory.ts";
import { emptyMarker } from "./reading.ts";
import { createTestWorld, type FakeSlack, type TestWorld } from "./testing.ts";
import type { DeletionWithoutAudience, DeliveredMessage } from "./listener.ts";

const hearsAll = { kinds: ["public_channel", "private_channel", "im", "mpim"] } as const;

async function oneWorkspace(options: Parameters<typeof createTestWorld>[0] = {}) {
  const world = await createTestWorld(options);
  const alice = await world.connect({
    appId: "A1",
    userId: "UALICE",
    ownerId: "owner-alice",
    hears: hearsAll,
  });
  const bob = await world.connect({
    appId: "A1",
    userId: "UBOB",
    ownerId: "owner-bob",
    hears: hearsAll,
  });
  return { world, alice, bob };
}
const texts = (world: TestWorld) => world.delivered.map((item) => item.message?.text);

describe("delivery", () => {
  test("an event is acknowledged before the project's handler runs, whatever the handler does", async () => {
    const failed: string[] = [];
    const { world } = await oneWorkspace({
      listen: {
        onMessage: async () => {
          throw new Error("the project's database is down");
        },
        onDeliveryFailed: (deliveryId) => void failed.push(deliveryId),
      },
    });
    world.fake.say({ channel: "CGEN1", user: "UCAROL", text: "acknowledged anyway" });
    await world.settle();
    expect(world.fake.unacked()).toEqual([]);
    expect(failed).toHaveLength(1);
    await world.stop();
  });

  test("a delivery that failed is delivered when the event comes again", async () => {
    let calls = 0;
    const { world } = await oneWorkspace({
      listen: {
        onMessage: async (message: DeliveredMessage) => {
          calls += 1;
          if (calls <= 3) throw new Error("down");
          world.delivered.push(message);
        },
      },
    });
    world.fake.say({ channel: "CGEN1", user: "UCAROL", text: "second chance" });
    await world.settle();
    expect(texts(world)).toEqual([]);
    const again = world.fake.emitted().at(-1);
    expect(await world.slack.listener.receive("A1", again?.payload)).toMatchObject({
      status: "delivered",
    });
    expect(await world.slack.listener.receive("A1", again?.payload)).toEqual({
      status: "duplicate",
    });
    expect(texts(world)).toEqual(["second chance"]);
    await world.stop();
  });

  test("the same event twice is delivered once", async () => {
    const { world } = await oneWorkspace();
    world.fake.duplicateNextEvent();
    world.fake.say({ channel: "CGEN1", user: "UCAROL", text: "only once" });
    await world.settle();
    expect(texts(world)).toEqual(["only once"]);
    await world.stop();
  });

  test("events out of order are all delivered, each with a stable id", async () => {
    const { world } = await oneWorkspace();
    world.fake.holdEvents();
    world.fake.say({ channel: "CGEN1", user: "UCAROL", text: "first" });
    world.fake.say({ channel: "CGEN1", user: "UCAROL", text: "second" });
    world.fake.releaseEvents({ reverse: true });
    await world.settle();
    expect(texts(world).sort()).toEqual(["first", "second"]);
    const ids = world.delivered.map((item) => item.deliveryId);
    expect(new Set(ids).size).toBe(2);
    expect(ids.every((id) => id.startsWith("A1|created:CGEN1:"))).toBe(true);
    await world.stop();
  });

  test("a lost event is found by the backfill, which live events never moved", async () => {
    const { world, alice } = await oneWorkspace();
    world.fake.say({ channel: "CGEN1", user: "UCAROL", text: "heard live" });
    world.fake.dropNextEvent();
    world.fake.say({ channel: "CGEN1", user: "UCAROL", text: "lost on the way" });
    await world.settle();
    expect(texts(world)).toEqual(["heard live"]);
    const session = await world.slack.session(alice.id, "owner-alice");
    const read = await session.read("CGEN1", { marker: emptyMarker() });
    expect(read.messages.map((message) => message.text)).toEqual(["heard live", "lost on the way"]);
    await world.stop();
  });

  test("an edit and a deletion are delivered with the audience", async () => {
    const { world, alice, bob } = await oneWorkspace();
    const session = await world.slack.session(alice.id, "owner-alice");
    const sent = await session.send({ channel: "CGEN1", text: "draft" });
    await session.edit({ channel: "CGEN1", ts: sent.ts, text: "final" });
    await session.remove({ channel: "CGEN1", ts: sent.ts });
    await world.settle();
    expect(world.delivered.map((item) => item.change)).toEqual(["created", "edited", "deleted"]);
    const edited = world.delivered.find((item) => item.change === "edited");
    expect(edited?.message?.text).toBe("final");
    expect([...(edited?.visibleTo ?? [])].sort()).toEqual([alice.id, bob.id].sort());
    expect(world.delivered.find((item) => item.change === "deleted")?.identity.ts).toBe(sent.ts);
    await world.stop();
  });

  test("a deletion whose audience cannot be known goes to its own callback, as an identity only; an edit is not passed on", async () => {
    const lost: DeletionWithoutAudience[] = [];
    const { world, alice } = await oneWorkspace({
      listen: { onDeletionWithoutAudience: (deletion) => void lost.push(deletion) },
    });
    const session = await world.slack.session(alice.id, "owner-alice");
    const inPublic = await session.send({ channel: "CGEN1", text: "to be changed" });
    const inPrivate = await session.send({ channel: "GPRIV1", text: "to be changed" });
    await world.settle();
    world.delivered.length = 0;
    // Slack cannot say who may see a public message, nor who is in a private conversation.
    world.fake.failNext({ method: "apps.event.authorizations.list", status: 500, times: 100 });
    world.fake.failNext({ method: "conversations.members", status: 500, times: 100 });
    await session.edit({ channel: "CGEN1", ts: inPublic.ts, text: "edited text" });
    await session.remove({ channel: "CGEN1", ts: inPublic.ts });
    await session.remove({ channel: "GPRIV1", ts: inPrivate.ts });
    await world.settle();
    expect(world.delivered).toEqual([]);
    // Two conversations are handled side by side: in no fixed order.
    lost.sort((left, right) => left.identity.channelId.localeCompare(right.identity.channelId));
    expect(lost).toEqual([
      { appId: "A1", teamId: "T1", identity: { channelId: "CGEN1", ts: inPublic.ts } },
      { appId: "A1", teamId: "T1", identity: { channelId: "GPRIV1", ts: inPrivate.ts } },
    ]);
    await world.stop();
  });

  test("a deletion nobody listens to is not passed on, and one the project cannot take stays in the journal", async () => {
    const lost: unknown[] = [];
    let takes = false;
    const { createMemoryJournal } = await import("./memory.ts");
    const journal = createMemoryJournal();
    const world = await createTestWorld({
      slackOptions: { journal },
      listen: {
        onDeletionWithoutAudience: (deletion) => {
          lost.push(deletion);
          if (!takes) throw new Error("the project cannot take it");
        },
      },
    });
    const alice = await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "owner-alice",
      hears: { kinds: ["im"] },
    });
    const session = await world.slack.session(alice.id, "owner-alice");
    // Alice hears direct messages only with Bob: a deletion in her chat with Carol is no doubt about who may see it.
    await world.slack.connections.setListening(alice.id, "owner-alice", {
      kinds: ["im"],
      directPeers: ["UBOB"],
    });
    const chat = await session.send({ channel: "DAC1", text: "with carol" });
    await world.settle();
    await session.remove({ channel: "DAC1", ts: chat.ts });
    await world.settle();
    expect(lost).toEqual([]);
    // She hears no private channel: nobody listens to this kind, so nothing is said about the conversation, whatever Slack answers.
    world.fake.failNext({ method: "conversations.members", status: 500, times: 100 });
    const sent = await session.send({ channel: "GPRIV1", text: "private" });
    await session.remove({ channel: "GPRIV1", ts: sent.ts });
    await world.settle();
    expect(lost).toEqual([]);
    await world.slack.connections.setListening(alice.id, "owner-alice", {
      kinds: ["private_channel"],
    });
    const second = await session.send({ channel: "GPRIV1", text: "private again" });
    await world.settle();
    await session.remove({ channel: "GPRIV1", ts: second.ts });
    await world.settle();
    expect(lost).toHaveLength(1);
    // The project could not take it: the entry stays for the next upkeep, which reports it.
    expect(journal.entries()).toHaveLength(1);
    takes = true;
    await world.stop();
  });

  test("the same message of a channel shared between two workspaces reaches the project once per app, with one identity", async () => {
    const world = await createTestWorld();
    world.fake.addConversation({
      id: "CSHARED",
      teamId: "T1",
      kind: "public_channel",
      name: "shared",
      members: ["UALICE", "UBOB"],
      externalTeams: ["T2"],
    });
    const alice1 = await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "owner-alice",
      hears: hearsAll,
    });
    const alice2 = await world.connect({
      appId: "A2",
      userId: "UALICE",
      ownerId: "owner-alice",
      hears: hearsAll,
    });
    world.fake.say({ channel: "CSHARED", user: "UBOB", text: "across the line" });
    await world.settle();
    const shared = world.delivered.filter((item) => item.message?.text === "across the line");
    expect(shared.map((item) => item.appId).sort()).toEqual(["A1", "A2"]);
    expect(
      new Set(shared.map((item) => `${item.identity.channelId}:${item.identity.ts}`)).size,
    ).toBe(1);
    expect(shared.every((item) => item.isExternallyShared)).toBe(true);
    expect(shared.find((item) => item.appId === "A1")?.visibleTo).toEqual([alice1.id]);
    expect(shared.find((item) => item.appId === "A2")?.visibleTo).toEqual([alice2.id]);
    await world.stop();
  });
});

describe("order", () => {
  test("a deletion never overtakes the creation it deletes, even when the creation is slower to decide", async () => {
    let current: FakeSlack;
    let slowFirst = true;
    const world = await createTestWorld({
      slackOptions: {
        fetch: async (url, init) => {
          if (String(url).includes("apps.event.authorizations.list") && slowFirst) {
            slowFirst = false;
            await Bun.sleep(30);
          }
          return current.fetch(url, init);
        },
      },
      onFake: (fake) => void (current = fake),
    });
    const alice = await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "owner-alice",
      hears: hearsAll,
    });
    const session = await world.slack.session(alice.id, "owner-alice");
    slowFirst = false;
    world.fake.holdEvents();
    const sent = await session.send({ channel: "CGEN1", text: "short lived" });
    await session.remove({ channel: "CGEN1", ts: sent.ts });
    slowFirst = true;
    world.fake.releaseEvents();
    await world.settle();
    await Bun.sleep(60);
    await world.settle();
    expect(world.delivered.map((item) => item.change)).toEqual(["created", "deleted"]);
    await world.stop();
  });
});

describe("the socket", () => {
  test("a dropped connection comes back, reports the gap, and delivery goes on", async () => {
    const gaps: { appId: string }[] = [];
    const { world } = await oneWorkspace({ listen: { onGap: (gap) => void gaps.push(gap) } });
    expect(world.fake.socketCount("A1")).toBe(1);
    world.fake.dropConnections("A1");
    await world.settle();
    expect(world.fake.socketCount("A1")).toBe(1);
    expect(gaps).toEqual([expect.objectContaining({ appId: "A1" })]);
    world.fake.say({ channel: "CGEN1", user: "UCAROL", text: "after the drop" });
    await world.settle();
    expect(texts(world)).toEqual(["after the drop"]);
    await world.stop();
  });

  test("a gap says which workspace and which connections (with their owners) to backfill: active ones that listen, of that app only", async () => {
    const gaps: { appId: string; teamId: string; connections: unknown }[] = [];
    const { world, alice, bob } = await oneWorkspace({
      listen: { onGap: (gap) => void gaps.push(gap) },
    });
    await world.connect({
      appId: "A1",
      userId: "UCAROL",
      ownerId: "owner-carol",
      hears: { kinds: [] },
    });
    await world.connect({ appId: "A2", userId: "UBOB", ownerId: "owner-bob", hears: hearsAll });
    await world.slack.connections.pause(bob.id, "owner-bob");
    world.fake.dropConnections("A1");
    await world.settle();
    expect(gaps).toHaveLength(1);
    expect(gaps[0]).toMatchObject({
      appId: "A1",
      teamId: "T1",
      connections: [{ connectionId: alice.id, ownerId: "owner-alice" }],
    });
    await world.stop();
  });

  test("a store that cannot be read still delivers the gap, saying the connections are not known", async () => {
    const gaps: { connections: unknown }[] = [];
    const store = createMemoryConnectionStore();
    let down = false;
    const { world } = await oneWorkspace({
      slackOptions: {
        store: {
          ...store,
          listByTeam: async (appId, teamId) => {
            if (down) throw new Error("store down");
            return store.listByTeam(appId, teamId);
          },
        },
      },
      listen: { onGap: (gap) => void gaps.push(gap) },
    });
    down = true;
    world.fake.dropConnections("A1");
    await world.settle();
    expect(gaps).toEqual([expect.objectContaining({ connections: null })]);
    await world.stop();
  });

  test("a store that hangs does not hold the gap back: it is delivered with the connections not known", async () => {
    const gaps: { connections: unknown }[] = [];
    const store = createMemoryConnectionStore();
    let hang = false;
    const { world } = await oneWorkspace({
      slackOptions: {
        projectTimeoutMs: 20,
        store: {
          ...store,
          listByTeam: (appId, teamId) =>
            hang ? new Promise(() => undefined) : store.listByTeam(appId, teamId),
        },
      },
      listen: { onGap: (gap) => void gaps.push(gap), callbackTimeoutMs: 400 },
    });
    hang = true;
    world.fake.dropConnections("A1");
    await world.settle();
    await Bun.sleep(100);
    expect(gaps).toEqual([expect.objectContaining({ connections: null })]);
    await world.stop();
  });

  test("on a refresh the new connection is open before the old one closes", async () => {
    const { world } = await oneWorkspace();
    world.fake.disconnect("A1", "refresh_requested");
    await world.settle();
    await Bun.sleep(5);
    expect(world.fake.maxSockets("A1")).toBe(2);
    expect(world.fake.socketCount("A1")).toBe(1);
    world.fake.say({ channel: "CGEN1", user: "UCAROL", text: "after the refresh" });
    await world.settle();
    expect(texts(world)).toEqual(["after the refresh"]);
    await world.stop();
  });

  test("when Socket Mode is turned off the kit stops and says so, instead of retrying", async () => {
    const fatal: string[] = [];
    const { world } = await oneWorkspace({
      listen: { onFatal: (_appId, reason) => void fatal.push(reason) },
    });
    world.fake.disconnect("A1", "link_disabled");
    await world.settle();
    await Bun.sleep(5);
    expect(fatal).toEqual(["link_disabled"]);
    expect(world.fake.socketCount("A1")).toBe(0);
    expect(
      world.fake
        .calls()
        .filter((call) => call.method === "apps.connections.open" && call.as === null),
    ).toHaveLength(2);
    await world.stop();
  });

  test("a refused app token is fatal, and a rate limit waits for Retry-After", async () => {
    const { world } = await oneWorkspace();
    const started = world.fake.now();
    world.fake.refuseConnections("ratelimited", { retryAfterSeconds: 7, times: 2 });
    world.fake.dropConnections("A1");
    await world.settle();
    await Bun.sleep(5);
    expect(world.fake.socketCount("A1")).toBe(1);
    expect(world.fake.now() - started).toBeGreaterThanOrEqual(14_000);
    const fatal: string[] = [];
    const second = await oneWorkspace({
      listen: { onFatal: (_appId, reason) => void fatal.push(reason) },
    });
    second.world.fake.refuseConnections("invalid_auth");
    second.world.fake.dropConnections("A1");
    await second.world.settle();
    await Bun.sleep(5);
    expect(fatal).toEqual(["invalid_auth"]);
    await world.stop();
    await second.world.stop();
  });

  test("after stop nothing is delivered and nothing reconnects", async () => {
    const { world } = await oneWorkspace();
    await world.stop();
    expect(world.fake.socketCount("A1")).toBe(0);
    world.fake.say({ channel: "CGEN1", user: "UCAROL", text: "nobody listens" });
    await world.settle();
    expect(world.delivered).toHaveLength(0);
    expect(world.fake.socketCount("A1")).toBe(0);
  });

  test("the lifecycle events end the connection: tokens revoked, app uninstalled", async () => {
    const lost: string[] = [];
    const { world, bob } = await oneWorkspace({
      listen: {
        onConnectionLost: (connection, reason) =>
          void lost.push(`${connection.slackUserId}:${reason}`),
      },
    });
    world.fake.revokeUser("A1", "UALICE");
    await world.settle();
    expect(lost).toEqual(["UALICE:tokens_revoked"]);
    expect(await world.slack.connections.listByOwner("owner-alice")).toEqual([]);
    expect((await world.slack.connections.listByOwner("owner-bob")).map((c) => c.id)).toEqual([
      bob.id,
    ]);
    world.fake.uninstall("A1");
    await world.settle();
    expect(await world.slack.connections.listByOwner("owner-bob")).toEqual([]);
    expect(lost).toContain("UBOB:app_uninstalled");
    await world.stop();
  });
});

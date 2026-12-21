// A conversation is named to the project only when somebody who listens to it is confirmed in it. Each test here was a reproduced
// failure: "Slack said they are not in it" is not "could not be asked", the channels a person chose bind an event of unknown kind, a
// retry asks nothing with the token of a connection paused meanwhile, and a deletion callback that failed is called again.
import { describe, expect, test } from "bun:test";
import { listenRefusal } from "./listening.ts";
import { createMemoryJournal } from "./memory.ts";
import type { AccessChanged, DeletionWithoutAudience, Undelivered } from "./listener.ts";
import { createTestWorld } from "./testing.ts";
import type { SlackConnection } from "./types.ts";

const tick = (ms = 0) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const deleted = (channel: string, ts: string, extra: Record<string, unknown> = {}) => ({
  type: "event_callback",
  api_app_id: "A1",
  team_id: "T1",
  event_id: `Ev${ts}`,
  event: { type: "message", subtype: "message_deleted", channel, deleted_ts: ts, ...extra },
});
const accessEvent = (type: string, channel: string, extra: Record<string, unknown> = {}) => ({
  type: "event_callback",
  api_app_id: "A1",
  team_id: "T1",
  event_id: `Ev-${type}-${channel}`,
  event: { type, channel, ...extra },
});

describe("somebody Slack said is not in a conversation is not a person who could not be asked", () => {
  async function aliceInBobOut(options: { onUndelivered: boolean }) {
    const lost: DeletionWithoutAudience[] = [];
    const notices: Undelivered[] = [];
    const world = await createTestWorld({
      listen: {
        onDeletionWithoutAudience: (deletion) => void lost.push(deletion),
        onUndelivered: options.onUndelivered ? (notice) => void notices.push(notice) : () => {},
      },
    });
    // Alice is in GPRIV1 and hears public channels only. Bob is not in it and hears private ones.
    const alice = await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "o-a",
      hears: { kinds: ["public_channel"] },
    });
    await world.connect({
      appId: "A1",
      userId: "UBOB",
      ownerId: "o-b",
      hears: { kinds: ["private_channel"] },
    });
    return { world, alice, lost, notices };
  }

  test("a message and its deletion in a private conversation nobody who listens is in tell the project nothing", async () => {
    const { world, alice, lost, notices } = await aliceInBobOut({ onUndelivered: true });
    const session = await world.slack.session(alice.id, "o-a");
    const sent = await session.send({ channel: "GPRIV1", text: "secret" });
    await world.settle();
    await session.remove({ channel: "GPRIV1", ts: sent.ts });
    await world.settle();
    expect(lost).toEqual([]);
    expect(notices).toEqual([]);
    expect(JSON.stringify(world.logs)).not.toContain("GPRIV1");
    await world.stop();
  });

  test("one person Slack said is not in it and another who could not be asked: the doubt is still told, by connection", async () => {
    const notices: Undelivered[] = [];
    const world = await createTestWorld({
      listen: { onUndelivered: (notice) => void notices.push(notice) },
    });
    // Bob is not in GPRIV1. Carol is, and excluded a channel, so her conversation must be read for its name: that read fails.
    await world.connect({
      appId: "A1",
      userId: "UBOB",
      ownerId: "o-b",
      hears: { kinds: ["private_channel"] },
    });
    await world.connect({
      appId: "A1",
      userId: "UCAROL",
      ownerId: "o-c",
      hears: { kinds: ["private_channel"], excludeChannels: ["GOTHER1"] },
    });
    world.fake.failNext({ method: "conversations.info", status: 500, times: 1000 });
    world.fake.say({ channel: "GPRIV1", user: "UALICE", text: "hi" });
    await world.settle();
    expect(notices).toEqual([
      expect.objectContaining({
        identity: null,
        reason: "membership_unverified",
        connections: [{ connectionId: "A1:T1:UCAROL", ownerId: "o-c" }],
      }),
    ]);
    await world.stop();
  });

  test("when Slack could not answer a deletion in a private conversation it is not named: the connection is told, after waiting", async () => {
    const { world, alice, lost, notices } = await aliceInBobOut({ onUndelivered: true });
    const session = await world.slack.session(alice.id, "o-a");
    const sent = await session.send({ channel: "GPRIV1", text: "secret" });
    await world.settle();
    world.fake.failNext({ method: "conversations.members", status: 500, times: 1000 });
    const before = world.fake.calls().length;
    await session.remove({ channel: "GPRIV1", ts: sent.ts });
    await world.settle();
    // Asked again before giving up, and never named to somebody nobody confirmed is in it.
    const asked = world.fake
      .calls()
      .slice(before)
      .filter((call) => call.method === "conversations.members");
    expect(asked.length).toBeGreaterThan(3);
    expect(lost).toEqual([]);
    expect(notices).toEqual([
      expect.objectContaining({
        identity: null,
        change: "deleted",
        messageTs: null,
        eventTs: null,
        eventId: null,
        reason: "membership_unverified",
        connections: [{ connectionId: "A1:T1:UBOB", ownerId: "o-b" }],
      }),
    ]);
    await world.stop();
  });
});

describe("an event that names nobody does not name a private conversation nobody listening is in", () => {
  async function watching(hears: Record<string, "private_channel" | "public_channel">) {
    const told: AccessChanged[] = [];
    const world = await createTestWorld({ listen: { onAccessChanged: (c) => void told.push(c) } });
    // Alice and Carol are in GPRIV1; Bob is not.
    for (const [userId, kind] of Object.entries(hears))
      await world.connect({
        appId: "A1",
        userId,
        ownerId: `o-${userId}`,
        hears: { kinds: [kind] },
      });
    return { world, told };
  }

  test("an archive or a deletion of it is not told when nobody who listens to private channels is in it", async () => {
    const { world, told } = await watching({ UALICE: "public_channel", UBOB: "private_channel" });
    await world.slack.listener.receive("A1", accessEvent("group_archive", "GPRIV1"));
    await world.slack.listener.receive("A1", accessEvent("group_deleted", "GPRIV1"));
    expect(told).toEqual([]);
    await world.stop();
  });

  test("Slack is not asked with the token of a connection that is paused or does not listen to private channels", async () => {
    const { world, told } = await watching({
      UALICE: "public_channel",
      UCAROL: "private_channel",
      UBOB: "private_channel",
    });
    await world.slack.connections.pause("A1:T1:UCAROL", "o-UCAROL");
    const before = world.fake.calls().length;
    await world.slack.listener.receive("A1", accessEvent("group_archive", "GPRIV1"));
    expect(told).toEqual([]);
    const askedAs = world.fake
      .calls()
      .slice(before)
      .map((call) => call.as);
    expect(askedAs).toContain("user:UBOB");
    expect(askedAs).not.toContain("user:UALICE");
    expect(askedAs).not.toContain("user:UCAROL");
    await world.stop();
  });

  test("it is told, with nobody named, once a connection that listens to private channels is in it", async () => {
    const { world, told } = await watching({ UCAROL: "private_channel", UBOB: "private_channel" });
    await world.slack.listener.receive("A1", accessEvent("group_archive", "GPRIV1"));
    expect(told).toEqual([
      expect.objectContaining({ channelId: "GPRIV1", reason: "archived", affected: null }),
    ]);
    await world.stop();
  });

  test("a change of id is about a private conversation: not told when nobody listening is in it", async () => {
    const { world, told } = await watching({ UALICE: "public_channel", UBOB: "private_channel" });
    await world.slack.listener.receive("A1", {
      type: "event_callback",
      api_app_id: "A1",
      team_id: "T1",
      event_id: "EvIdChanged",
      event: { type: "channel_id_changed", old_channel_id: "GPRIV1", new_channel_id: "GNEW1" },
    });
    // The same for an event that says nothing of what the conversation is and names nobody.
    await world.slack.listener.receive("A1", accessEvent("member_left_channel", "GPRIV1"));
    expect(told).toEqual([]);
    await world.stop();
  });

  test("a public channel is told as before, and a person who is named is told whatever the conversation", async () => {
    const { world, told } = await watching({ UALICE: "public_channel" });
    await world.slack.listener.receive("A1", accessEvent("channel_archive", "CGEN1"));
    await world.slack.listener.receive(
      "A1",
      accessEvent("member_left_channel", "GPRIV1", { user: "UALICE" }),
    );
    expect(told.map((change) => [change.channelId, change.affected === null])).toEqual([
      ["CGEN1", true],
      ["GPRIV1", false],
    ]);
    await world.stop();
  });

  test("when Slack cannot say who is in it the event is not taken in silence: it fails, and Slack sends it again", async () => {
    const { world, told } = await watching({ UCAROL: "private_channel" });
    world.fake.failNext({ method: "conversations.members", status: 500, times: 1000 });
    await expect(
      world.slack.listener.receive("A1", accessEvent("group_archive", "GPRIV1")),
    ).rejects.toThrow();
    expect(told).toEqual([]);
    await world.stop();
  });
});

describe("the channels a person chose bind an event whose kind is not known", () => {
  const connection = (listening: SlackConnection["listening"]): SlackConnection => ({
    id: "A1:T1:UBOB",
    appId: "A1",
    teamId: "T1",
    slackUserId: "UBOB",
    ownerId: "o-b",
    status: "active",
    scopes: ["groups:history", "im:history", "mpim:history"],
    listening,
    createdAt: 0,
    version: 1,
  });
  const unknown = { id: "GPRIV1", kind: null } as const;

  test("a list that does not hold the id refuses, whatever the person hears, and a conversation known to be direct is not bound by it", () => {
    const only = connection({ kinds: ["private_channel"], channels: ["GOTHER1"] });
    expect(listenRefusal(only, unknown)).toBe("channel_not_heard");
    // Somebody who hears direct conversations may be hearing this one: its id is judged once Slack says what it is.
    const direct = connection({ kinds: ["private_channel", "im"], channels: ["GOTHER1"] });
    expect(listenRefusal(direct, unknown)).toBeNull();
    expect(listenRefusal(direct, { id: "GPRIV1", kind: "private_channel" })).toBe(
      "channel_not_heard",
    );
    expect(listenRefusal(direct, { id: "DAC1", kind: "im" })).toBeNull();
    expect(
      listenRefusal(connection({ kinds: ["mpim"], channels: ["GOTHER1"] }), {
        id: "GDM1",
        kind: "mpim",
      }),
    ).toBeNull();
    expect(
      listenRefusal(connection({ kinds: ["private_channel"], channels: ["GPRIV1"] }), unknown),
    ).toBeNull();
    expect(
      listenRefusal(
        connection({ kinds: ["private_channel"], excludeChannels: ["GPRIV1"] }),
        unknown,
      ),
    ).toBe("channel_excluded");
  });

  test("a person who chose channels still reads a direct conversation: the id is judged once Slack says what it is", async () => {
    const world = await createTestWorld();
    const alice = await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "o-a",
      hears: { kinds: ["im", "public_channel"], channels: ["CGEN1"] },
    });
    const session = await world.slack.session(alice.id, "o-a");
    await expect(session.read("DAC1")).resolves.toBeDefined();
    await expect(session.read("GPRIV1")).rejects.toMatchObject({ kind: "forbidden" });
    await world.stop();
  });

  test("a deletion with no channel_type is judged as a private conversation: nobody who is not in it is told, whatever they chose", async () => {
    const lost: DeletionWithoutAudience[] = [];
    const notices: Undelivered[] = [];
    const world = await createTestWorld({
      listen: {
        onDeletionWithoutAudience: (deletion) => void lost.push(deletion),
        onUndelivered: (notice) => void notices.push(notice),
      },
    });
    const bob = await world.connect({
      appId: "A1",
      userId: "UBOB",
      ownerId: "o-b",
      hears: { kinds: ["private_channel"], channels: ["GOTHER1"] },
    });
    await world.slack.listener.receive("A1", deleted("GPRIV1", "1700000000.000009"));
    expect([lost, notices]).toEqual([[], []]);
    await world.slack.connections.setListening(bob.id, "o-b", {
      kinds: ["private_channel", "im"],
      channels: ["GOTHER1"],
    });
    // The kind is not known and the person may hear direct chats: who is in the conversation is read, and Bob is not in it.
    await world.slack.listener.receive("A1", deleted("GPRIV1", "1700000000.000011"));
    expect([lost, notices]).toEqual([[], []]);
    await world.slack.connections.setListening(bob.id, "o-b", {
      kinds: ["private_channel"],
      channels: ["GPRIV1"],
    });
    await world.slack.listener.receive("A1", deleted("GPRIV1", "1700000000.000010"));
    expect([lost, notices]).toEqual([[], []]);
    await world.stop();
  });
});

describe("a retry asks nothing with the token of a connection that was paused meanwhile", () => {
  test("Alice paused while the first attempt ran is not asked who is in the conversation", async () => {
    let attempts = 0;
    let callsAtPause = 0;
    const failures: unknown[] = [];
    let world: Awaited<ReturnType<typeof createTestWorld>> | null = null;
    let aliceId = "";
    world = await createTestWorld({
      listen: {
        onDeliveryFailed: (_deliveryId, error) => void failures.push(error),
        onMessage: async () => {
          attempts += 1;
          if (attempts > 1) return;
          await world?.slack.connections.pause(aliceId, "o-a");
          callsAtPause = world?.fake.calls().length ?? 0;
          throw new Error("down");
        },
      },
    });
    const alice = await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "o-a",
      hears: { kinds: ["private_channel"] },
    });
    aliceId = alice.id;
    world.fake.say({ channel: "GPRIV1", user: "UCAROL", text: "hi" });
    await world.settle();
    expect(attempts).toBe(1);
    // Nobody who may have it is left: it is withdrawn, which is not a failure.
    expect(failures).toEqual([]);
    expect(callsAtPause).toBeGreaterThan(0);
    expect(world.fake.calls().slice(callsAtPause)).toEqual([]);
    await world.stop();
  });
});

describe("a deletion the project could not take is told again by the upkeep", () => {
  test("the callback is called again until the project takes it, and no longer", async () => {
    const calls: DeletionWithoutAudience[] = [];
    let takes = false;
    const world = await createTestWorld({
      listen: {
        maintainEveryMs: 0,
        onDeletionWithoutAudience: (deletion) => {
          calls.push(deletion);
          if (!takes) throw new Error("down");
        },
      },
    });
    const alice = await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "o-a",
      hears: { kinds: ["public_channel"] },
    });
    const session = await world.slack.session(alice.id, "o-a");
    const sent = await session.send({ channel: "CGEN1", text: "public" });
    await world.settle();
    world.fake.failNext({ method: "apps.event.authorizations.list", status: 500, times: 1000 });
    await session.remove({ channel: "CGEN1", ts: sent.ts });
    await world.settle();
    expect(calls).toHaveLength(1);
    // The project is still down at the next upkeep: told again, the entry stays.
    world.fake.advance(120_000);
    await world.slack.listener.maintain();
    await world.settle();
    expect(calls).toHaveLength(2);
    takes = true;
    world.fake.advance(120_000);
    await world.slack.listener.maintain();
    await world.settle();
    expect(calls).toHaveLength(3);
    expect(calls.every((call) => call.identity.channelId === "CGEN1")).toBe(true);
    expect(new Set(calls.map((call) => call.identity.ts)).size).toBe(1);
    // Taken: the entry is gone and nothing is told again.
    world.fake.advance(120_000);
    await world.slack.listener.maintain();
    await world.settle();
    expect(calls).toHaveLength(3);
    await world.stop();
  });

  test("a deletion left by a process that died is told, unless it is a private conversation nobody listening is in", async () => {
    const calls: DeletionWithoutAudience[] = [];
    const journal = createMemoryJournal();
    const world = await createTestWorld({
      slackOptions: { journal },
      listen: {
        maintainEveryMs: 0,
        onDeletionWithoutAudience: (deletion) => void calls.push(deletion),
      },
    });
    const alice = await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "o-a",
      hears: { kinds: ["public_channel"] },
    });
    const bob = await world.connect({
      appId: "A1",
      userId: "UBOB",
      ownerId: "o-b",
      hears: { kinds: ["public_channel", "private_channel"] },
    });
    world.fake.leave("GPRIV1", "UALICE");
    const left = (
      id: string,
      channelId: string,
      kind: "private_channel" | "public_channel",
      change: "created" | "deleted" = "deleted",
    ) =>
      journal.record(
        {
          id,
          appId: "A1",
          teamId: "T1",
          channelId,
          ts: "1700000000.000100",
          eventId: null,
          change,
          kind,
          connectionIds: [alice.id, bob.id],
          instance: "gone",
        },
        0,
      );
    await left("private", "GPRIV1", "private_channel");
    await left("public", "CGEN1", "public_channel");
    // Only a deletion is told through this callback: a message that was never delivered is backfilled through the notice.
    await left("created", "CGEN1", "public_channel", "created");
    await world.slack.listener.maintain();
    await tick(5);
    // Alice left the private conversation and Bob never was in it: only the public one is told.
    expect(calls.map((call) => call.identity.channelId)).toEqual(["CGEN1"]);
    expect(journal.entries()).toEqual([]);
    await world.stop();
  });
});

describe("what a person who chose channels and hears direct chats is owed", () => {
  test("a person who hears only some channels is asked nothing about another conversation, and a direct chat is still readable and rechecked", async () => {
    const world = await createTestWorld();
    const alice = await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "o-a",
      hears: { kinds: ["public_channel"], channels: ["CGEN1"] },
    });
    const session = await world.slack.session(alice.id, "o-a");
    const before = world.fake.calls().length;
    await expect(session.read("GPRIV1")).rejects.toMatchObject({ kind: "forbidden" });
    expect(world.fake.calls().slice(before)).toEqual([]);
    await world.slack.connections.setListening(alice.id, "o-a", {
      kinds: ["im", "public_channel"],
      channels: ["CGEN1"],
    });
    await expect(session.read("DAC1")).resolves.toBeDefined();
    expect(await world.slack.recheckAudience({ appId: "A1", channelId: "DAC1" })).toMatchObject({
      canSee: [alice.id],
      cannotSee: [],
    });
    await world.stop();
  });

  test("a message with no channel_type is judged as a private conversation: who is in it hears it, who is not does not", async () => {
    const world = await createTestWorld();
    const alice = await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "o-a",
      hears: { kinds: ["im", "public_channel"], channels: ["CGEN1"] },
    });
    await world.connect({
      appId: "A1",
      userId: "UBOB",
      ownerId: "o-b",
      hears: { kinds: ["im"] },
    });
    await world.slack.listener.receive("A1", {
      type: "event_callback",
      api_app_id: "A1",
      team_id: "T1",
      event_id: "EvNoType",
      event: {
        type: "message",
        channel: "DAC1",
        user: "UCAROL",
        text: "hi",
        ts: "1700000000.000200",
      },
    });
    expect(world.delivered.map((item) => item.visibleTo)).toEqual([[alice.id]]);
    await world.stop();
  });

  test("the new id of a private conversation goes to who is in it, and to nobody who only named its id", async () => {
    const told: { channelId: string; newChannelId?: string }[] = [];
    const world = await createTestWorld({
      listen: { maintainEveryMs: 0, onAccessChanged: (change) => void told.push(change) },
    });
    const hears = { kinds: ["private_channel"], channels: ["GPRIV1"] } as const;
    // Carol is in GPRIV1, Bob is not: both chose its id.
    const carol = await world.connect({ appId: "A1", userId: "UCAROL", ownerId: "o-c", hears });
    const bob = await world.connect({ appId: "A1", userId: "UBOB", ownerId: "o-b", hears });
    world.fake.changeChannelId("GPRIV1", "GNEW1");
    await world.settle();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect((await world.slack.connections.get(carol.id, "o-c")).listening.channels).toEqual([
      "GNEW1",
    ]);
    const kept = await world.slack.connections.get(bob.id, "o-b");
    expect(kept.listening.channels).toEqual(["GPRIV1"]);
    expect(told).toHaveLength(1);
    await world.stop();
  });
});

describe("a deletion a dead process left, of a conversation whose kind was not known", () => {
  test("is judged as a private conversation: named to who is in it, and to nobody else", async () => {
    const journal = createMemoryJournal();
    const lost: DeletionWithoutAudience[] = [];
    const notices: Undelivered[] = [];
    const world = await createTestWorld({
      slackOptions: { journal },
      listen: {
        onDeletionWithoutAudience: (deletion) => void lost.push(deletion),
        onUndelivered: (notice) => void notices.push(notice),
      },
    });
    const both = { kinds: ["private_channel", "mpim"] } as const;
    await world.connect({ appId: "A1", userId: "UALICE", ownerId: "o-a", hears: both });
    await world.connect({ appId: "A1", userId: "UBOB", ownerId: "o-b", hears: both });
    await journal.record(
      {
        id: "gone|1",
        appId: "A1",
        teamId: "T1",
        channelId: "GPRIV1",
        ts: "1700000000.000300",
        eventId: "Ev1",
        change: "deleted",
        kind: null,
        connectionIds: ["A1:T1:UALICE", "A1:T1:UBOB"],
        instance: "gone",
      },
      0,
    );
    await world.slack.listener.maintain();
    expect(lost.map((deletion) => deletion.identity.channelId)).toEqual(["GPRIV1"]);
    expect(notices.map((notice) => notice.identity?.channelId)).toEqual(["GPRIV1"]);
    expect(notices[0]?.connections.map((c) => c.connectionId)).toEqual(["A1:T1:UALICE"]);
    await world.stop();
  });
});

describe("the new id of a private conversation one person excluded", () => {
  test("nothing is read with the token of the person who excluded it, and their exclusion follows to the new id", async () => {
    const methods: string[] = [];
    let fake: { fetch: (url: string, init?: RequestInit) => Promise<Response> } | undefined;
    const world = await createTestWorld({
      onFake: (created) => void (fake = created),
      slackOptions: {
        fetch: (url: string, init: RequestInit) => {
          methods.push(url.split("/api/")[1] ?? url);
          return (fake as NonNullable<typeof fake>).fetch(url, init);
        },
      },
      listen: { maintainEveryMs: 0 },
    });
    const alice = await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "oa",
      hears: {
        kinds: ["public_channel", "private_channel", "im", "mpim"],
        excludeChannels: ["GPRIV1"],
      },
    });
    methods.length = 0;
    world.fake.changeChannelId("GPRIV1", "GNEW1");
    await world.settle();
    await tick(50);
    expect(methods.filter((method) => method.startsWith("conversations."))).toEqual([]);
    // The exclusion follows the conversation to its new id, from the stored row alone.
    expect((await world.slack.connections.get(alice.id, "oa")).listening.excludeChannels).toEqual([
      "GNEW1",
    ]);
    await world.stop();
  });
});

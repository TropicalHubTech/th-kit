// Where a private conversation may be named, and who a person is: the dedupe store never sees a conversation nobody is confirmed in,
// a deletion is not named on a failed read, a conversion to private reaches the project without the event Slack does not send to
// person tokens, a store is not taken at its word, and an event that contradicts its own id is judged as private.
import { describe, expect, test } from "bun:test";
import { connectionsOf } from "./audience.ts";
import { parseEvent } from "./events.ts";
import type {
  AccessChanged,
  DedupeStore,
  DeletionWithoutAudience,
  Undelivered,
} from "./listener.ts";
import { compareTs } from "./messages.ts";
import { createMemoryConnectionStore, createMemoryJournal } from "./memory.ts";
import { createAppManifest } from "./manifest.ts";
import { SLACK_CAPABILITIES, type SlackCapability } from "./scopes.ts";
import { createTestWorld } from "./testing.ts";
import type { ConnectionStore } from "./types.ts";

const everything = { kinds: ["public_channel", "private_channel", "im", "mpim"] } as const;

describe("the dedupe store and the log never see a conversation nobody is confirmed in", () => {
  test("only the event id is claimed until somebody who listens is confirmed in the conversation", async () => {
    const keys: string[] = [];
    const dedupe: DedupeStore = {
      claim: async (key) => (keys.push(key), true),
      release: async () => undefined,
    };
    const journal = createMemoryJournal();
    const world = await createTestWorld({
      slackOptions: { journal },
      // Slack hands the event to everybody who listens, members or not: the kit is what keeps the conversation private.
      fakeOptions: { overbroadAudience: true },
      listen: { dedupe, maintainEveryMs: 0 },
    });
    // Bob listens to private channels and is not in GPRIV1; Alice and Carol are.
    await world.connect({ appId: "A1", userId: "UBOB", ownerId: "o-b", hears: everything });
    world.fake.say({ channel: "GPRIV1", user: "UALICE", text: "alice and carol only" });
    await world.settle();
    expect(world.delivered).toEqual([]);
    expect(keys.length).toBeGreaterThan(0);
    for (const key of keys) expect(key).not.toContain("GPRIV1");
    expect(JSON.stringify(world.logs)).not.toContain("GPRIV1");
    // The journal is the project's own store and only holds the entry while the message is being handled.
    expect(journal.entries()).toEqual([]);

    keys.length = 0;
    await world.connect({ appId: "A1", userId: "UALICE", ownerId: "o-a", hears: everything });
    world.fake.say({ channel: "GPRIV1", user: "UCAROL", text: "alice is in it now" });
    await world.settle();
    expect(world.delivered).toHaveLength(1);
    // The first key never names the conversation; the one that does comes once somebody is confirmed in it.
    expect(keys[0]).not.toContain("GPRIV1");
    expect(keys.some((key) => key.includes("GPRIV1"))).toBe(true);
    await world.stop();
  });
});

describe("a deletion in a private conversation is not named on a failed read", () => {
  test("a read that fails and then answers is waited for: the deletion is delivered as usual", async () => {
    const lost: DeletionWithoutAudience[] = [];
    const world = await createTestWorld({
      listen: { onDeletionWithoutAudience: (deletion) => void lost.push(deletion) },
    });
    const alice = await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "o-a",
      hears: everything,
    });
    const session = await world.slack.session(alice.id, "o-a");
    const sent = await session.send({ channel: "GPRIV1", text: "secret" });
    await world.settle();
    world.delivered.length = 0;
    // One attempt of the read is three calls: the next attempt finds Slack answering.
    world.fake.failNext({ method: "conversations.members", status: 500, times: 3 });
    await session.remove({ channel: "GPRIV1", ts: sent.ts });
    await world.settle();
    expect(lost).toEqual([]);
    expect(world.delivered.map((item) => item.change)).toEqual(["deleted"]);
    await world.stop();
  });
});

describe("a notice of an acknowledged message can be ordered against another about the same message", () => {
  test("a recovered creation and a recovered deletion share the message ts and are ordered by eventTs", async () => {
    const journal = createMemoryJournal();
    const notices: Undelivered[] = [];
    const world = await createTestWorld({
      slackOptions: { journal },
      listen: { maintainEveryMs: 0, onUndelivered: (notice) => void notices.push(notice) },
    });
    const alice = await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "o-a",
      hears: everything,
    });
    const entry = (id: string, change: "created" | "deleted", eventTs: string) => ({
      id,
      appId: "A1",
      teamId: "T1",
      channelId: "GPRIV1",
      ts: "1700000000.000100",
      eventId: `Ev-${id}`,
      eventTs,
      change,
      kind: "private_channel" as const,
      connectionIds: [alice.id],
      instance: "gone",
    });
    // Recorded in the opposite order of what happened.
    await journal.record(entry("d", "deleted", "1700000000.000300"), 0);
    await journal.record(entry("c", "created", "1700000000.000200"), 0);
    await world.slack.listener.maintain();
    expect(new Set(notices.map((notice) => notice.messageTs))).toEqual(
      new Set(["1700000000.000100"]),
    );
    const ordered = [...notices].sort((left, right) =>
      compareTs(left.eventTs ?? "0", right.eventTs ?? "0"),
    );
    expect(ordered.map((notice) => notice.change)).toEqual(["created", "deleted"]);
    await world.stop();
  });
});

describe("a public channel that became private reaches the project", () => {
  test("the conversion message of the channel is told even when nobody connected is in it", async () => {
    const changes: AccessChanged[] = [];
    const world = await createTestWorld({
      listen: { onAccessChanged: (change) => void changes.push(change) },
    });
    world.fake.addUser({ id: "UDAVE", teamId: "T1", name: "dave" });
    await world.connect({
      appId: "A1",
      userId: "UDAVE",
      ownerId: "o-d",
      hears: { kinds: ["public_channel"] },
    });
    await world.slack.listener.receive("A1", {
      type: "event_callback",
      api_app_id: "A1",
      team_id: "T1",
      event_id: "EvConvert",
      event: {
        type: "message",
        subtype: "channel_convert_to_private",
        channel: "CGEN1",
        channel_type: "channel",
        ts: "1700000000.000100",
        event_ts: "1700000000.000100",
      },
    });
    expect(changes).toMatchObject([
      { channelId: "CGEN1", reason: "converted_to_private", userId: null, affected: null },
    ]);
    await world.stop();
  });

  test("a private message of a channel known as public tells the project, whoever the message goes to", async () => {
    const changes: AccessChanged[] = [];
    const world = await createTestWorld({
      listen: { onAccessChanged: (change) => void changes.push(change) },
    });
    world.fake.addUser({ id: "UDAVE", teamId: "T1", name: "dave" });
    await world.connect({
      appId: "A1",
      userId: "UDAVE",
      ownerId: "o-d",
      hears: { kinds: ["public_channel"] },
    });
    await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "o-a",
      hears: { kinds: ["private_channel"] },
    });
    world.fake.say({ channel: "CGEN1", user: "UBOB", text: "public" });
    await world.settle();
    world.fake.convertToPrivate("CGEN1");
    world.fake.say({ channel: "CGEN1", user: "UBOB", text: "private now" });
    await world.settle();
    expect(changes.map((change) => change.reason)).toEqual(["converted_to_private"]);
    // Dave is not in it any more and hears no private channel: he is not handed the message.
    expect(world.delivered.map((item) => item.visibleTo)).toEqual([["A1:T1:UALICE"]]);
    await world.stop();
  });
});

describe("a late public event of a channel that is private now", () => {
  test("does not make it public again: the conversion is told once", async () => {
    const changes: AccessChanged[] = [];
    const world = await createTestWorld({
      listen: { maintainEveryMs: 0, onAccessChanged: (change) => void changes.push(change) },
    });
    await world.connect({ appId: "A1", userId: "UALICE", ownerId: "o-a", hears: everything });
    world.fake.say({ channel: "CGEN1", user: "UBOB", text: "public" });
    await world.settle();
    const earlier = structuredClone(world.fake.emitted().at(-1)?.payload) as {
      event_id: string;
      event: { ts: string; event_ts?: string };
    };
    world.fake.convertToPrivate("CGEN1");
    world.fake.say({ channel: "CGEN1", user: "UALICE", text: "private now" });
    await world.settle();
    // Slack sends an older event again, as another delivery.
    earlier.event_id = "EvLate1";
    earlier.event.ts = "1699999999.000001";
    delete earlier.event.event_ts;
    await world.slack.listener.receive("A1", earlier);
    world.fake.say({ channel: "CGEN1", user: "UALICE", text: "still private" });
    await world.settle();
    expect(changes.map((change) => change.reason)).toEqual(["converted_to_private"]);
    await world.stop();
  });
});

describe("the manifest asks Slack only for events a person token can have", () => {
  test("every capability together emits exactly the events the validator accepted", () => {
    const capabilities = Object.keys(SLACK_CAPABILITIES) as SlackCapability[];
    const manifest = createAppManifest({
      name: "kit",
      capabilities,
      redirectUrls: ["https://example.com/callback"],
    });
    expect([...manifest.settings.event_subscriptions.user_events].sort()).toEqual(
      [
        "app_uninstalled",
        "channel_archive",
        "channel_deleted",
        "channel_id_changed",
        "channel_left",
        "group_archive",
        "group_deleted",
        "group_left",
        "member_left_channel",
        "message.channels",
        "message.groups",
        "message.im",
        "message.mpim",
        "tokens_revoked",
      ].sort(),
    );
  });
});

describe("a store is not taken at its word, and a person is a workspace and a user", () => {
  test("a connection of another app, another workspace, with an id its fields do not make, or with no owner is not used", async () => {
    const inner = createMemoryConnectionStore();
    const base = {
      status: "active" as const,
      scopes: ["channels:history"],
      listening: { kinds: ["public_channel" as const] },
      createdAt: 0,
      version: 1,
    };
    const good = {
      ...base,
      id: "A1:T1:UALICE",
      appId: "A1",
      teamId: "T1",
      slackUserId: "UALICE",
      ownerId: "o-a",
    };
    const hostile = [
      { ...good, id: "A2:T1:UALICE", appId: "A2" },
      { ...good, id: "A1:T2:UALICE", teamId: "T2" },
      { ...good, id: "A1:T1:UBOB" },
      { ...good, id: "A1:T1:UCAROL", slackUserId: "UCAROL", ownerId: "" },
    ];
    const store: ConnectionStore = {
      ...inner,
      listByTeam: async () => [good, ...hostile],
    };
    expect((await connectionsOf(store, { appId: "A1", teamId: "T1" })).map((c) => c.id)).toEqual([
      "A1:T1:UALICE",
    ]);
  });

  test("somebody of another workspace with the same user id leaving is not taken for the person of this one", async () => {
    const changes: AccessChanged[] = [];
    const world = await createTestWorld({
      listen: { onAccessChanged: (change) => void changes.push(change) },
    });
    const alice = await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "o-a",
      hears: everything,
    });
    const leaving = (team: string | null) => ({
      type: "event_callback",
      api_app_id: "A1",
      team_id: "T1",
      event_id: `Ev-left-${team}`,
      event: {
        type: "member_left_channel",
        user: "UALICE",
        channel: "CGEN1",
        ...(team ? { team } : {}),
      },
    });
    await world.slack.listener.receive("A1", leaving("T2"));
    expect(changes).toEqual([]);
    await world.slack.listener.receive("A1", leaving("T1"));
    expect(changes).toMatchObject([
      { userId: "UALICE", affected: [{ connectionId: alice.id, ownerId: "o-a" }] },
    ]);
    await world.stop();
  });
});

describe("a kind that contradicts the id is judged as a private conversation", () => {
  test("a direct message that says it is a public channel is judged by who is in it", async () => {
    const world = await createTestWorld();
    const alice = await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "o-a",
      hears: everything,
    });
    await world.connect({ appId: "A1", userId: "UBOB", ownerId: "o-b", hears: everything });
    world.fake.say({ channel: "DAC1", user: "UCAROL", text: "dm" });
    await world.settle();
    world.delivered.length = 0;
    const payload = structuredClone(world.fake.emitted().at(-1)?.payload) as {
      event_id: string;
      event: Record<string, unknown>;
    };
    payload.event_id = "EvLie";
    payload.event.ts = "1700000000.999999";
    payload.event.channel_type = "channel";
    const before = world.fake
      .calls()
      .filter((call) => call.method === "conversations.members").length;
    await world.slack.listener.receive("A1", payload);
    const after = world.fake
      .calls()
      .filter((call) => call.method === "conversations.members").length;
    // Bob is not in the conversation: it is read, and only Alice is handed the message.
    expect(after).toBeGreaterThan(before);
    expect(world.delivered.map((item) => item.visibleTo)).toEqual([[alice.id]]);
    await world.stop();
  });

  test("the kind of an event is kept only when its id allows it", () => {
    const kindOf = (channel: string, type: string) =>
      (
        parseEvent({
          type: "event_callback",
          api_app_id: "A1",
          event_id: "Ev1",
          event: { type: "message", channel, channel_type: type, ts: "1.000001", text: "x" },
        }) as { kind: string | null }
      ).kind;
    expect(kindOf("CGEN1", "channel")).toBe("public_channel");
    expect(kindOf("GPRIV1", "channel")).toBeNull();
    expect(kindOf("DAC1", "channel")).toBeNull();
    expect(kindOf("DAC1", "im")).toBe("im");
    expect(kindOf("CGEN1", "im")).toBeNull();
    expect(kindOf("CPRIV1", "group")).toBe("private_channel");
  });
});

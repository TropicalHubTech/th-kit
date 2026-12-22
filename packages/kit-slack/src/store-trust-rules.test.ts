// A store is not taken at its word, wherever the kit reads it: a connection of another app or workspace that it hands back is neither
// told about, nor forgotten, nor heard for, and its message is not kept in the journal.
import { describe, expect, test } from "bun:test";
import type { AccessChanged, Undelivered } from "./listener.ts";
import { createMemoryConnectionStore, createMemoryJournal } from "./memory.ts";
import { createTestWorld } from "./testing.ts";
import type { ConnectionStore, SlackConnection } from "./types.ts";

const tick = (ms = 0) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const everything = { kinds: ["public_channel", "private_channel", "im", "mpim"] } as const;

/** A row of an app and a workspace that are not the ones asked for, listening to everything. */
const foreign = (status: SlackConnection["status"] = "active"): SlackConnection => ({
  id: "A9:T9:UZED",
  appId: "A9",
  teamId: "T9",
  slackUserId: "UZED",
  ownerId: "o-z",
  status,
  scopes: ["channels:history", "groups:history", "im:history", "mpim:history"],
  listening: everything,
  createdAt: 0,
  version: 1,
});

async function worldWith(extra: SlackConnection, hears: readonly string[] = []) {
  const inner = createMemoryConnectionStore();
  const store: ConnectionStore = {
    ...inner,
    listByTeam: async (appId, teamId) => [...(await inner.listByTeam(appId, teamId)), extra],
  };
  const lost: string[] = [];
  const changes: AccessChanged[] = [];
  const notices: Undelivered[] = [];
  const records: string[] = [];
  const journalInner = createMemoryJournal();
  const journal = {
    ...journalInner,
    record: (...args: Parameters<typeof journalInner.record>) => {
      records.push(args[0].channelId);
      return journalInner.record(...args);
    },
  };
  const world = await createTestWorld({
    slackOptions: { store, journal },
    listen: {
      maintainEveryMs: 0,
      onConnectionLost: (connection) => void lost.push(connection.id),
      onAccessChanged: (change) => void changes.push(change),
      onUndelivered: (notice) => void notices.push(notice),
    },
  });
  await world.connect({
    appId: "A1",
    userId: "UALICE",
    ownerId: "o-a",
    hears: { kinds: hears as never },
  });
  return { world, lost, changes, notices, records };
}

describe("a row that is not of this app and workspace", () => {
  test("is not told that the app was uninstalled", async () => {
    const { world, lost } = await worldWith(foreign());
    world.fake.uninstall("A1");
    await world.settle();
    await tick(20);
    expect(lost).toEqual(["A1:T1:UALICE"]);
    await world.stop();
  });

  test("is not told that its token stopped working", async () => {
    const { world, lost } = await worldWith(foreign("needs_reauth"));
    await world.slack.listener.maintain();
    expect(lost).toEqual([]);
    await world.stop();
  });

  test("is not told that the person left a channel", async () => {
    // Another app's row for the same person of the same workspace.
    const { world, changes } = await worldWith({
      ...foreign(),
      id: "A9:T1:UALICE",
      teamId: "T1",
      slackUserId: "UALICE",
    });
    await world.slack.listener.receive("A1", {
      type: "event_callback",
      api_app_id: "A1",
      team_id: "T1",
      event_id: "EvLeft",
      event: { type: "member_left_channel", user: "UALICE", team: "T1", channel: "CGEN1" },
    });
    expect(changes).toMatchObject([
      { userId: "UALICE", affected: [{ connectionId: "A1:T1:UALICE", ownerId: "o-a" }] },
    ]);
    await world.stop();
  });

  test("is not heard for: the message is not even written in the journal", async () => {
    const { world, records, notices } = await worldWith(foreign());
    world.fake.say({ channel: "CGEN1", user: "UBOB", text: "nobody here listens" });
    await world.settle();
    expect(records).toEqual([]);
    expect(notices).toEqual([]);
    await world.stop();
  });
});

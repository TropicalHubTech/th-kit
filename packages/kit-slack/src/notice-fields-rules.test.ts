// What a notice says about a message depends on what is known of the conversation: a public channel hides nothing, a conversation
// that may be private says nothing of the message to somebody not confirmed in it. The journal keeps the event's own clock.
import { describe, expect, test } from "bun:test";
import type { Undelivered } from "./listener.ts";
import { createMemoryConnectionStore, createMemoryJournal } from "./memory.ts";
import { patchConnection } from "./patch.ts";
import { createTestWorld } from "./testing.ts";

const tick = (ms = 0) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const everything = { kinds: ["public_channel", "private_channel", "im", "mpim"] } as const;

async function until(condition: () => boolean, ms = 4000) {
  const end = Date.now() + ms;
  while (!condition() && Date.now() < end) await tick(2);
}

async function deadAlice() {
  const store = createMemoryConnectionStore();
  const journalInner = createMemoryJournal();
  const entries: { eventTs?: string | null; channelId: string }[] = [];
  const journal = {
    ...journalInner,
    record: (...args: Parameters<typeof journalInner.record>) => {
      entries.push(args[0]);
      return journalInner.record(...args);
    },
  };
  const notices: Undelivered[] = [];
  const world = await createTestWorld({
    slackOptions: { store, journal },
    listen: { maintainEveryMs: 0, onUndelivered: (notice) => void notices.push(notice) },
  });
  const alice = await world.connect({
    appId: "A1",
    userId: "UALICE",
    ownerId: "o-a",
    hears: everything,
  });
  await patchConnection(store, alice.id, (current) => ({ ...current, status: "needs_reauth" }));
  return { world, notices, entries, journal: journalInner, alice };
}

describe("a notice to a connection whose token stopped working", () => {
  test("of a message of a public channel carries the message, the event and its clock", async () => {
    const { world, notices } = await deadAlice();
    world.fake.say({ channel: "CGEN1", user: "UBOB", text: "public" });
    await until(() => notices.length > 0);
    const event = world.fake.emitted().at(-1)?.payload as {
      event_id: string;
      event: { ts: string; event_ts: string };
    };
    expect(notices[0]).toMatchObject({
      identity: null,
      messageTs: event.event.ts,
      eventTs: event.event.event_ts,
      eventId: event.event_id,
    });
    await world.stop();
  });

  test("of a message of a private channel says nothing of it", async () => {
    const { world, notices } = await deadAlice();
    world.fake.say({ channel: "GPRIV1", user: "UCAROL", text: "private" });
    await until(() => notices.length > 0);
    expect(notices[0]).toMatchObject({
      identity: null,
      messageTs: null,
      eventTs: null,
      eventId: null,
    });
    await world.stop();
  });

  test("of a message whose kind is not known says nothing of it either", async () => {
    const { world, notices } = await deadAlice();
    // Says it is a public channel, and its id says it is not: judged as a private conversation.
    await world.slack.listener.receive("A1", {
      type: "event_callback",
      api_app_id: "A1",
      team_id: "T1",
      event_id: "EvLie",
      event: {
        type: "message",
        channel: "GPRIV1",
        channel_type: "channel",
        user: "UCAROL",
        text: "x",
        ts: "1700000000.000100",
        event_ts: "1700000000.000100",
      },
    });
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatchObject({ messageTs: null, eventTs: null, eventId: null });
    await world.stop();
  });
});

describe("the journal and the notice that is recovered from it", () => {
  test("keep the event's own clock", async () => {
    const { world, entries, journal, alice } = await deadAlice();
    world.fake.say({ channel: "CGEN1", user: "UBOB", text: "public" });
    await until(() => entries.length > 0);
    const event = world.fake.emitted().at(-1)?.payload as { event: { event_ts: string } };
    expect(entries[0]?.eventTs).toBe(event.event.event_ts);
    // A recovered notice says the clock of the entry.
    const notices: Undelivered[] = [];
    const again = await createTestWorld({
      slackOptions: { journal },
      listen: { maintainEveryMs: 0, onUndelivered: (notice) => void notices.push(notice) },
    });
    await again.connect({ appId: "A1", userId: "UALICE", ownerId: "o-a", hears: everything });
    const row = (id: string, eventTs: string) => ({
      id,
      appId: "A1",
      teamId: "T1",
      channelId: "CGEN1",
      ts: "1700000000.000100",
      eventId: `Ev-${id}`,
      eventTs,
      change: "created" as const,
      kind: "public_channel" as const,
      connectionIds: [alice.id],
      instance: "gone",
    });
    await journal.record(row("x", "1700000000.000300"), 0);
    await journal.record(row("y", "1700000000.000200"), 0);
    await again.slack.listener.maintain();
    expect(notices.map((notice) => notice.eventTs).sort()).toEqual([
      "1700000000.000200",
      "1700000000.000300",
    ]);
    await again.stop();
    await world.stop();
  });
});

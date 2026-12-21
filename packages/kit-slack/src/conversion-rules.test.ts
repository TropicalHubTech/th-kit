// A channel that became private is told to the project once, whoever listens, and told again only when the project could not take it or
// when it was public again in between. What was seen of a channel never makes the project hear a conversion twice.
import { describe, expect, test } from "bun:test";
import type { AccessChanged } from "./listener.ts";
import { createTestWorld } from "./testing.ts";

const everything = { kinds: ["public_channel", "private_channel", "im", "mpim"] } as const;

const message = (channel: string, type: string, ts: string, id: string) => ({
  type: "event_callback",
  api_app_id: "A1",
  team_id: "T1",
  event_id: id,
  event: {
    type: "message",
    channel,
    channel_type: type,
    user: "UBOB",
    text: "x",
    ts,
    event_ts: ts,
  },
});

async function watching(
  onAccessChanged: (change: AccessChanged) => void,
  hears: { kinds: readonly ("public_channel" | "private_channel" | "im" | "mpim")[] } = everything,
  onFake?: Parameters<typeof createTestWorld>[0] extends infer O
    ? O extends { onFake?: infer F }
      ? F
      : never
    : never,
) {
  const world = await createTestWorld({
    listen: { maintainEveryMs: 0, onAccessChanged },
    ...(onFake ? { onFake } : {}),
  });
  await world.connect({ appId: "A1", userId: "UALICE", ownerId: "o-a", hears: hears as never });
  return world;
}

describe("a conversion to private", () => {
  test("that a message of the channel itself told is not told again by the next private message", async () => {
    const changes: AccessChanged[] = [];
    const world = await watching((change) => void changes.push(change));
    world.fake.say({ channel: "CGEN1", user: "UBOB", text: "public" });
    await world.settle();
    await world.slack.listener.receive("A1", {
      type: "event_callback",
      api_app_id: "A1",
      team_id: "T1",
      event_id: "EvConvertOnce",
      event: {
        type: "message",
        subtype: "channel_convert_to_private",
        channel: "CGEN1",
        channel_type: "channel",
        ts: "1700000000.000100",
        event_ts: "1700000000.000100",
      },
    });
    world.fake.convertToPrivate("CGEN1");
    world.fake.say({ channel: "CGEN1", user: "UBOB", text: "private now" });
    await world.settle();
    expect(changes.map((change) => change.reason)).toEqual(["converted_to_private"]);
    await world.stop();
  });

  test("that the project could not take is told again at the next message", async () => {
    const changes: AccessChanged[] = [];
    let asked = 0;
    const world = await watching((change) => {
      asked += 1;
      if (asked === 1) throw new Error("project down");
      changes.push(change);
    });
    world.fake.say({ channel: "CGEN1", user: "UBOB", text: "public" });
    await world.settle();
    world.fake.convertToPrivate("CGEN1");
    world.fake.say({ channel: "CGEN1", user: "UBOB", text: "private now" });
    await world.settle();
    world.fake.say({ channel: "CGEN1", user: "UBOB", text: "private again" });
    await world.settle();
    expect(asked).toBeGreaterThanOrEqual(2);
    expect(changes.map((change) => change.reason)).toEqual(["converted_to_private"]);
    await world.stop();
  });

  test("is told again when the channel was public again in between", async () => {
    const changes: AccessChanged[] = [];
    const world = await watching((change) => void changes.push(change));
    world.fake.say({ channel: "CGEN1", user: "UBOB", text: "public" });
    await world.settle();
    world.fake.convertToPrivate("CGEN1");
    world.fake.say({ channel: "CGEN1", user: "UBOB", text: "private" });
    await world.settle();
    expect(changes).toHaveLength(1);
    // A later event of the channel says it is public again, and then it answers as private again.
    await world.slack.listener.receive(
      "A1",
      message("CGEN1", "channel", "1999999999.000100", "EvPublicAgain"),
    );
    world.fake.say({ channel: "CGEN1", user: "UBOB", text: "private once more" });
    await world.settle();
    expect(changes.map((change) => change.reason)).toEqual([
      "converted_to_private",
      "converted_to_private",
    ]);
    await world.stop();
  });

  test("is not told for a group chat that has the id of a channel seen as public", async () => {
    const changes: AccessChanged[] = [];
    const world = await watching(
      (change) => void changes.push(change),
      everything,
      (fake) =>
        fake.addConversation({
          id: "CMPX1",
          teamId: "T1",
          kind: "mpim",
          members: ["UALICE", "UBOB", "UCAROL"],
        }),
    );
    await world.slack.listener.receive(
      "A1",
      message("CMPX1", "channel", "1700000000.000100", "Ev1"),
    );
    await world.slack.listener.receive("A1", message("CMPX1", "mpim", "1700000000.000200", "Ev2"));
    expect(changes).toEqual([]);
    await world.stop();
  });

  test("is told to the project even when nobody who listens is in the channel", async () => {
    const changes: AccessChanged[] = [];
    const world = await createTestWorld({
      listen: { maintainEveryMs: 0, onAccessChanged: (change) => void changes.push(change) },
    });
    world.fake.addUser({ id: "UDAVE", teamId: "T1", name: "dave" });
    // Dave hears public channels and is in none of them.
    await world.connect({
      appId: "A1",
      userId: "UDAVE",
      ownerId: "o-d",
      hears: { kinds: ["public_channel"] },
    });
    await world.slack.listener.receive(
      "A1",
      message("CGEN1", "channel", "1700000000.000100", "EvPublic"),
    );
    // Nobody connected is in it, so Slack sends nothing to this app but what the project's own route receives.
    await world.slack.listener.receive(
      "A1",
      message("CGEN1", "group", "1700000000.000200", "EvPrivateNow"),
    );
    expect(changes.map((change) => change.reason)).toEqual(["converted_to_private"]);
    await world.stop();
  });
});

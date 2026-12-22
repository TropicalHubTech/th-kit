// A conversation whose id changed: the listening follows the new id only for a person confirmed to be in it, a person who excluded the
// id is not read with, and Slack is asked again when nobody could be read.
import { describe, expect, test } from "bun:test";
import { createTestWorld } from "./testing.ts";

const idChanged = {
  type: "event_callback",
  api_app_id: "A1",
  team_id: "T1",
  event_id: "EvIdChanged",
  event: { type: "channel_id_changed", old_channel_id: "GPRIV1", new_channel_id: "GNEW1" },
};

async function worldOf(onFake = true) {
  const world = await createTestWorld({
    listen: { maintainEveryMs: 0 },
    ...(onFake
      ? {
          onFake: (fake) =>
            fake.addConversation({
              id: "GNEW1",
              teamId: "T1",
              kind: "private_channel",
              members: ["UALICE", "UCAROL"],
            }),
        }
      : {}),
  });
  return world;
}

const channelsOf = async (world: Awaited<ReturnType<typeof worldOf>>, owner: string) =>
  (await world.slack.connections.listByOwner(owner))[0]?.listening.channels;

describe("the listening follows a new id", () => {
  test("of a conversation the person is in", async () => {
    const world = await worldOf();
    await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "o-a",
      hears: { kinds: ["private_channel"], channels: ["GPRIV1"] },
    });
    await world.slack.listener.receive("A1", idChanged);
    expect(await channelsOf(world, "o-a")).toEqual(["GNEW1"]);
    await world.stop();
  });

  test("not when it cannot be read who is in the new one, and then the event is not taken", async () => {
    const world = await worldOf();
    await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "o-a",
      hears: { kinds: ["private_channel"], channels: ["GPRIV1"] },
    });
    world.fake.failNext({ method: "conversations.members", status: 500, times: 1000 });
    await expect(world.slack.listener.receive("A1", idChanged)).rejects.toThrow();
    expect(await channelsOf(world, "o-a")).toEqual(["GPRIV1"]);
    await world.stop();
  });

  test("by the person who can be read, even when another could not be: the event is taken", async () => {
    const world = await worldOf();
    await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "o-a",
      hears: { kinds: ["private_channel"], channels: ["GPRIV1"] },
    });
    await world.connect({
      appId: "A1",
      userId: "UCAROL",
      ownerId: "o-c",
      hears: { kinds: ["private_channel"], channels: ["GPRIV1"] },
    });
    // The first person's read fails (all the attempts of the call), the second one's works.
    world.fake.failNext({ method: "conversations.members", status: 500, times: 3 });
    await world.slack.listener.receive("A1", idChanged);
    expect(await channelsOf(world, "o-a")).toEqual(["GPRIV1"]);
    expect(await channelsOf(world, "o-c")).toEqual(["GNEW1"]);
    await world.stop();
  });

  test("not by a person who excluded the old id: it is not read with their token and their exclusion is kept", async () => {
    const world = await worldOf();
    await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "o-a",
      hears: { kinds: ["private_channel"], excludeChannels: ["GPRIV1"] },
    });
    const before = world.fake.calls().length;
    await world.slack.listener.receive("A1", idChanged);
    const asAlice = world.fake
      .calls()
      .slice(before)
      .filter((call) => call.as === "user:UALICE" && call.method === "conversations.members");
    expect(asAlice).toEqual([]);
    await world.stop();
  });

  test("nor by a person who excluded the new id: it is not read with their token either", async () => {
    const world = await worldOf();
    await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "o-a",
      hears: { kinds: ["private_channel"], excludeChannels: ["GNEW1"] },
    });
    const before = world.fake.calls().length;
    await world.slack.listener.receive("A1", idChanged);
    const asAlice = world.fake
      .calls()
      .slice(before)
      .filter((call) => call.as === "user:UALICE" && call.method === "conversations.members");
    expect(asAlice).toEqual([]);
    await world.stop();
  });
});

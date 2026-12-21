// What an event says is kept only when its own id allows it, and a person who left is named by workspace and user together.
import { describe, expect, test } from "bun:test";
import { parseEvent } from "./events.ts";
import type { AccessChanged } from "./listener.ts";
import { createTestWorld } from "./testing.ts";

const kindOf = (channel: string, type: string) =>
  (
    parseEvent({
      type: "event_callback",
      api_app_id: "A1",
      event_id: "Ev1",
      event: { type: "message", channel, channel_type: type, ts: "1.000001", text: "x" },
    }) as { kind: string | null }
  ).kind;

describe("the kind an event states", () => {
  test("is kept for a private channel and a group chat whose id is not a direct message's", () => {
    expect(kindOf("GPRIV1", "group")).toBe("private_channel");
    expect(kindOf("CPRIV1", "group")).toBe("private_channel");
    expect(kindOf("GGRP1", "mpim")).toBe("mpim");
    expect(kindOf("CMPX1", "mpim")).toBe("mpim");
  });

  test("is dropped when the id is a direct message's and the event says it is a private channel or a group chat", () => {
    expect(kindOf("DAC1", "group")).toBeNull();
    expect(kindOf("DAC1", "mpim")).toBeNull();
  });
});

describe("a person who left a channel", () => {
  test("is named by workspace and user: an event that names no workspace names nobody", async () => {
    const changes: AccessChanged[] = [];
    const world = await createTestWorld({
      listen: { maintainEveryMs: 0, onAccessChanged: (change) => void changes.push(change) },
    });
    await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "o-a",
      hears: { kinds: ["private_channel"] },
    });
    // No workspace anywhere in the event: the person is not taken by the user id alone; the conversation is told without a person.
    await world.slack.listener.receive("A1", {
      type: "event_callback",
      api_app_id: "A1",
      event_id: "EvLeftNoTeam",
      event: { type: "member_left_channel", user: "UALICE", channel: "GPRIV1" },
    });
    expect(changes).toMatchObject([{ channelId: "GPRIV1", userId: null, affected: null }]);
    await world.stop();
  });
});

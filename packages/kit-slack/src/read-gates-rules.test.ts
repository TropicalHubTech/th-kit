// Four gates of what a connection may read: a paused connection is not read even to check a revocation, a lookup is not made for a
// connection that hears nothing, an uncertain send can be settled where the listening does not reach (and only that send), and an
// exclusion follows a conversation to its new id without reading anything with the token of who excluded it.
import { describe, expect, test } from "bun:test";
import { createTestWorld, type FakeSlack } from "./testing.ts";

const tick = (ms = 0) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const everything = { kinds: ["public_channel", "private_channel", "im", "mpim"] } as const;

/** A world that records the method of every call that reaches Slack. */
async function recordedWorld(options: Parameters<typeof createTestWorld>[0] = {}) {
  const methods: string[] = [];
  let fake: FakeSlack | undefined;
  const world = await createTestWorld({
    ...options,
    onFake: (created) => void (fake = created),
    slackOptions: {
      ...options.slackOptions,
      fetch: (url: string, init: RequestInit) => {
        methods.push((url.split("/api/")[1] ?? url).split("?")[0] ?? url);
        return (fake as FakeSlack).fetch(url, init);
      },
    },
  });
  return { world, methods };
}

describe("a revocation that names a paused connection", () => {
  test("is not checked with its token: nothing is read and the connection stays paused", async () => {
    const { world, methods } = await recordedWorld();
    const alice = await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "oa",
      hears: everything,
    });
    await world.slack.connections.pause(alice.id, "oa");
    methods.length = 0;
    world.fake.claimRevoked("A1", "UALICE");
    await world.settle();
    expect(methods.filter((method) => method === "auth.test")).toEqual([]);
    expect((await world.slack.connections.get(alice.id, "oa")).status).toBe("paused");
    await world.stop();
  });
});

describe("a lookup for a connection that hears nothing", () => {
  test("is not made: person and download are refused before Slack is asked", async () => {
    const { world, methods } = await recordedWorld();
    const alice = await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "oa",
      hears: { kinds: [] },
    });
    const session = await world.slack.session(alice.id, "oa");
    methods.length = 0;
    await expect(session.person("UBOB")).rejects.toMatchObject({ kind: "forbidden" });
    await expect(session.download("F1")).rejects.toMatchObject({ kind: "forbidden" });
    expect(methods.filter((method) => method === "users.info" || method === "files.info")).toEqual(
      [],
    );
    await world.stop();
  });
});

describe("a send whose outcome is unknown, outside the listening", () => {
  async function unknownSend(hears: { kinds: string[] }) {
    const { world, methods } = await recordedWorld();
    const alice = await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "oa",
      hears: hears as never,
    });
    const session = await world.slack.session(alice.id, "oa");
    world.fake.failNext({ method: "chat.postMessage", network: true, applied: true });
    const failure = await session.send({ channel: "CGEN1", text: "did it go" }).catch((e) => e);
    return { world, alice, session, methods, failure };
  }

  test("is settled by looking for that message only, and the permission ends with the settling", async () => {
    const { world, session, failure } = await unknownSend({ kinds: ["private_channel"] });
    expect(failure.kind).toBe("unknown_outcome");
    // Another text, or another conversation, is not covered.
    await expect(
      session.findOwnMessage({ channel: "CGEN1", text: "something else", afterTs: "0.000001" }),
    ).rejects.toMatchObject({ kind: "forbidden" });
    await expect(
      session.findOwnMessage({ channel: "CGEN2", text: "did it go", afterTs: "0.000001" }),
    ).rejects.toThrow();
    const settled = await session.findOwnMessage({
      channel: "CGEN1",
      text: "did it go",
      afterTs: "0.000001",
    });
    expect(settled.status).toBe("found");
    await expect(
      session.findOwnMessage({ channel: "CGEN1", text: "did it go", afterTs: "0.000001" }),
    ).rejects.toMatchObject({ kind: "forbidden" });
    await world.stop();
  });

  test("is not settled for a paused connection", async () => {
    const { world, alice, session } = await unknownSend({ kinds: ["private_channel"] });
    await world.slack.connections.pause(alice.id, "oa");
    await expect(
      session.findOwnMessage({ channel: "CGEN1", text: "did it go", afterTs: "0.000001" }),
    ).rejects.toMatchObject({ kind: "forbidden" });
    await world.stop();
  });
});

describe("the new id of a private conversation that somebody only excluded", () => {
  test("is kept excluded while the connection is paused, and nothing is read with its token", async () => {
    const { world, methods } = await recordedWorld({ listen: { maintainEveryMs: 0 } });
    const alice = await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "oa",
      hears: { ...everything, excludeChannels: ["GPRIV1"] },
    });
    await world.slack.connections.pause(alice.id, "oa");
    methods.length = 0;
    world.fake.changeChannelId("GPRIV1", "GNEW1");
    await world.settle();
    await tick(50);
    expect(methods.filter((method) => method.startsWith("conversations."))).toEqual([]);
    expect((await world.slack.connections.get(alice.id, "oa")).listening.excludeChannels).toEqual([
      "GNEW1",
    ]);
    await world.stop();
  });
});

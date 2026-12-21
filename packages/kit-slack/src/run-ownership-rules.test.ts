// A stop ends the work of ITS listening run and nothing else: not a token refresh that Slack already answered, not the run of another
// listen, not what the project's own callbacks call through the public API. A paused connection reads nothing, and a conversation
// whose kind is unknown is judged against every private kind its id allows.
import { describe, expect, test } from "bun:test";
import { createTestWorld, type FakeSlack } from "./testing.ts";

const tick = (ms = 0) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const everything = { kinds: ["public_channel", "private_channel", "im", "mpim"] } as const;

async function until(condition: () => boolean, ms = 4000) {
  const end = Date.now() + ms;
  while (!condition() && Date.now() < end) await tick(2);
}

describe("what a stop does not end", () => {
  test("a token refresh the run started and a public call shares survives the stop", async () => {
    let fake: FakeSlack | undefined;
    const world = await createTestWorld({
      rotation: true,
      onFake: (created) => void (fake = created),
      slackOptions: {
        fetch: async (url, init) => {
          const answer = await (fake as FakeSlack).fetch(url, init);
          if (url.includes("oauth.v2.access") && String(init.body).includes("refresh_token"))
            await tick(400);
          return answer;
        },
      },
    });
    const alice = await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "oa",
      hears: everything,
    });
    const session = await world.slack.session(alice.id, "oa");
    (fake as FakeSlack).advance(13 * 3600 * 1000);
    // The run starts the refresh (it reads who is in a private conversation with the person's token), the project's call joins it.
    world.fake.say({ channel: "GPRIV1", user: "UCAROL", text: "hello" });
    await tick(100);
    const publicCall = session.send({ channel: "CGEN1", text: "from the project" }).then(
      () => "sent",
      (error: unknown) => error,
    );
    await tick(50);
    await world.listening.stop({ timeoutMs: 100 });
    expect(await publicCall).toBe("sent");
    expect((await world.slack.connections.get(alice.id, "oa")).status).toBe("active");
  });

  test("the stop of an old listening, once or twice, leaves the run of a newer listen alone", async () => {
    const world = await createTestWorld();
    await world.connect({ appId: "A1", userId: "UALICE", ownerId: "oa", hears: everything });
    const first = world.listening;
    await first.stop({ timeoutMs: 50 });
    const heard: string[] = [];
    const second = await world.slack.listen({
      onMessage: async (message) => void heard.push(message.message?.text ?? ""),
      createSocket: (url) => world.fake.createSocket(url),
      random: () => 0,
      stableAfterMs: 0,
      maintainEveryMs: 0,
    });
    await first.stop({ timeoutMs: 50 });
    world.fake.say({ channel: "CGEN1", user: "UBOB", text: "after a second stop of the first" });
    await until(() => heard.length === 1);
    expect(heard).toEqual(["after a second stop of the first"]);
    await second.stop({ timeoutMs: 500 });
  });

  test("a public call a callback makes after the stop is a public call", async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => void (release = resolve));
    let outcome = "not run";
    const world = await createTestWorld({
      listen: {
        maintainEveryMs: 0,
        handlerTimeoutMs: 60_000,
        handlerAbortGraceMs: 60_000,
        onMessage: async (message) => {
          await gate;
          const session = await world.slack.session(message.visibleTo[0] as string, "oa");
          outcome = await session.send({ channel: "CGEN1", text: "reply" }).then(
            () => "sent",
            (error: unknown) => String(error),
          );
        },
      },
    });
    await world.connect({ appId: "A1", userId: "UALICE", ownerId: "oa", hears: everything });
    world.fake.say({ channel: "CGEN1", user: "UBOB", text: "hello" });
    await tick(50);
    await world.listening.stop({ timeoutMs: 100 });
    release();
    await until(() => outcome !== "not run");
    expect(outcome).toBe("sent");
  });
});

describe("what a connection that is paused or a kind that is unknown is not read with", () => {
  test("a paused connection is read with nothing when its exclusions are set", async () => {
    const world = await createTestWorld();
    const alice = await world.connect({ appId: "A1", userId: "UALICE", ownerId: "oa" });
    await world.slack.connections.pause(alice.id, "oa");
    const before = world.fake.calls().length;
    const { connection } = await world.slack.connections.setListening(alice.id, "oa", {
      kinds: ["public_channel", "private_channel"],
      excludeChannels: ["GPRIV1"],
    });
    const asPerson = world.fake
      .calls()
      .slice(before)
      .filter((call) => String(call.as).startsWith("user:"));
    expect(asPerson).toEqual([]);
    expect(connection.status).toBe("paused");
    expect(connection.listening.excludeChannels).toEqual(["GPRIV1"]);
    await world.stop();
  });

  test("a conversation whose kind is missing and whose id starts with C may be a group chat", async () => {
    const world = await createTestWorld({
      listen: { socket: false, maintainEveryMs: 0 },
      onFake: (fake) =>
        fake.addConversation({
          id: "CMPX1",
          teamId: "T1",
          kind: "mpim",
          members: ["UALICE", "UBOB", "UCAROL"],
        }),
    });
    // Alice hears private channels, not group chats.
    await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "oa",
      hears: { kinds: ["private_channel"] },
    });
    await world.slack.listener.accept("A1", {
      type: "event_callback",
      team_id: "T1",
      api_app_id: "A1",
      event_id: "EvM1",
      event_time: 1,
      event: {
        type: "message",
        channel: "CMPX1",
        user: "UBOB",
        text: "a group chat",
        ts: "1700000000.000100",
        event_ts: "1700000000.000100",
      },
      authorizations: [{ team_id: "T1", user_id: "UALICE", is_bot: false }],
    });
    await world.settle();
    expect(world.delivered).toEqual([]);
    await world.stop();
  });
});

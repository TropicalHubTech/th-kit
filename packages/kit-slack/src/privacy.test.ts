// The central rule: a person never receives, even indirectly, a conversation they are not in. Every test has two people and two
// workspaces; each guard of the rule has a test that fails when the guard is removed.
import { describe, expect, test } from "bun:test";
import { audienceOf, standingOf, type Authorizations } from "./audience.ts";
import { createSlackReadTools } from "./tools.ts";
import { runTool } from "@tropicalhub/kit-tools";
import { createTestWorld, type FakeSlack, type TestWorld } from "./testing.ts";
import type { SlackConnection } from "./types.ts";

/** alice and bob in T1 (app A1), alice and bob again in T2 (app A2): the same Slack user ids in both. */
async function twoWorkspaces(options: Parameters<typeof createTestWorld>[0] = {}) {
  const world = await createTestWorld(options);
  const hearsAll = { kinds: ["public_channel", "private_channel", "im", "mpim"] } as const;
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
  const alice2 = await world.connect({
    appId: "A2",
    userId: "UALICE",
    ownerId: "owner-alice",
    hears: hearsAll,
  });
  const bob2 = await world.connect({
    appId: "A2",
    userId: "UBOB",
    ownerId: "owner-bob",
    hears: hearsAll,
  });
  return { world, alice, bob, alice2, bob2 };
}

let current: FakeSlack;
const idsOf = (world: TestWorld, text: string) =>
  world.delivered.filter((item) => item.message?.text === text);

describe("who receives a message", () => {
  test("a private channel where only one person is in the list: the other person gets nothing", async () => {
    const { world, alice, bob, alice2, bob2 } = await twoWorkspaces();
    world.fake.say({ channel: "GPRIV1", user: "UCAROL", text: "secret plan" });
    await world.settle();
    const delivered = idsOf(world, "secret plan");
    expect(delivered).toHaveLength(1);
    expect(delivered[0]?.visibleTo).toEqual([alice.id]);
    const everyone = world.delivered.flatMap((item) => item.visibleTo);
    for (const other of [bob, alice2, bob2]) expect(everyone).not.toContain(other.id);
    await world.stop();
  });

  test("the envelope names one person and the full list has two: both receive, over several pages", async () => {
    const { world, alice, bob } = await twoWorkspaces({ authorizationPageSize: 1 });
    world.fake.say({ channel: "CGEN1", user: "UCAROL", text: "hello everyone" });
    await world.settle();
    const delivered = idsOf(world, "hello everyone");
    expect(delivered).toHaveLength(1);
    expect([...(delivered[0]?.visibleTo ?? [])].sort()).toEqual([alice.id, bob.id].sort());
    const pages = world.fake
      .calls()
      .filter((call) => call.method === "apps.event.authorizations.list");
    expect(pages.length).toBeGreaterThanOrEqual(2);
    await world.stop();
  });

  test("a list that fails on its second page: nobody receives, and nothing but fixed keys is logged", async () => {
    const { world } = await twoWorkspaces({ authorizationPageSize: 1 });
    world.fake.failNext({
      method: "apps.event.authorizations.list",
      after: 1,
      status: 500,
      times: 10,
    });
    world.fake.say({ channel: "CGEN1", user: "UCAROL", text: "private words 12345" });
    await world.settle();
    expect(idsOf(world, "private words 12345")).toHaveLength(0);
    expect(
      world.logs.some(
        (entry) => entry.event === "dropped" && entry.reason === "visibility_unknown",
      ),
    ).toBe(true);
    expect(JSON.stringify(world.logs)).not.toContain("private words");
    await world.stop();
  });

  test("a list that is rate limited counts as unknown, never as empty or as the envelope's one person", async () => {
    const { world } = await twoWorkspaces();
    world.fake.failNext({
      method: "apps.event.authorizations.list",
      status: 429,
      retryAfterSeconds: 3600,
      times: 10,
    });
    world.fake.say({ channel: "CGEN1", user: "UCAROL", text: "while limited" });
    await world.settle();
    expect(idsOf(world, "while limited")).toHaveLength(0);
    await world.stop();
  });

  test("the same user id in two workspaces: only the connection of the workspace of the event receives", async () => {
    const { world, alice, alice2 } = await twoWorkspaces();
    world.fake.say({ channel: "CGEN1", user: "UCAROL", text: "t1 only" });
    world.fake.say({ channel: "CGEN2", user: "UBOB", text: "t2 only" });
    await world.settle();
    expect(idsOf(world, "t1 only").flatMap((item) => item.visibleTo)).toContain(alice.id);
    expect(idsOf(world, "t1 only").flatMap((item) => item.visibleTo)).not.toContain(alice2.id);
    expect(idsOf(world, "t2 only").flatMap((item) => item.visibleTo)).toContain(alice2.id);
    expect(idsOf(world, "t2 only").flatMap((item) => item.visibleTo)).not.toContain(alice.id);
    await world.stop();
  });

  test("a direct message reaches only the people in it", async () => {
    const { world, alice, bob } = await twoWorkspaces();
    world.fake.say({ channel: "DAC1", user: "UCAROL", text: "just between us" });
    world.fake.say({ channel: "DAB1", user: "UBOB", text: "bob to alice" });
    await world.settle();
    expect(idsOf(world, "just between us").flatMap((item) => item.visibleTo)).toEqual([alice.id]);
    expect(
      idsOf(world, "bob to alice")
        .flatMap((item) => item.visibleTo)
        .sort(),
    ).toEqual([alice.id, bob.id].sort());
    await world.stop();
  });

  test("a person who left a private channel stops receiving at the next message", async () => {
    const { world, alice } = await twoWorkspaces();
    world.fake.say({ channel: "GPRIV1", user: "UCAROL", text: "before leaving" });
    await world.settle();
    expect(idsOf(world, "before leaving").flatMap((item) => item.visibleTo)).toEqual([alice.id]);
    world.fake.leave("GPRIV1", "UALICE");
    world.fake.say({ channel: "GPRIV1", user: "UCAROL", text: "after leaving" });
    await world.settle();
    expect(idsOf(world, "after leaving")).toHaveLength(0);
    await world.stop();
  });

  test("a paused or revoked connection receives nothing", async () => {
    const { world, alice, bob } = await twoWorkspaces();
    await world.slack.connections.pause(alice.id, "owner-alice");
    world.fake.say({ channel: "CGEN1", user: "UCAROL", text: "while paused" });
    await world.settle();
    expect(idsOf(world, "while paused").flatMap((item) => item.visibleTo)).toEqual([bob.id]);
    await world.slack.connections.resume(alice.id, "owner-alice");
    world.fake.revokeUser("A1", "UALICE");
    await world.settle();
    world.fake.say({ channel: "CGEN1", user: "UCAROL", text: "after revoking" });
    await world.settle();
    expect(idsOf(world, "after revoking").flatMap((item) => item.visibleTo)).toEqual([bob.id]);
    expect(
      (await world.slack.connections.listByOwner("owner-alice")).map((item) => item.id),
    ).toEqual(["A2:T2:UALICE"]);
    await world.stop();
  });

  test("nothing is heard until a kind is declared", async () => {
    const world = await createTestWorld();
    await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "owner-alice",
      hears: { kinds: [] },
    });
    world.fake.say({ channel: "CGEN1", user: "UCAROL", text: "into silence" });
    await world.settle();
    expect(world.delivered).toHaveLength(0);
    await world.stop();
  });

  test("direct peers: a direct message is heard only with the people allowed, a group only when every other member is", async () => {
    const world = await createTestWorld();
    const alice = await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "owner-alice",
      hears: { kinds: ["im", "mpim"], directPeers: ["UBOB"] },
    });
    world.fake.say({ channel: "DAC1", user: "UCAROL", text: "from carol" });
    world.fake.say({ channel: "DAB1", user: "UBOB", text: "from bob" });
    world.fake.say({ channel: "MPAC1", user: "UBOB", text: "group with carol" });
    await world.settle();
    expect(idsOf(world, "from bob").flatMap((item) => item.visibleTo)).toEqual([alice.id]);
    expect(idsOf(world, "from carol")).toHaveLength(0);
    expect(idsOf(world, "group with carol")).toHaveLength(0);
    await world.stop();
  });

  test("a direct message whose peer cannot be read is not heard", async () => {
    const world = await createTestWorld();
    await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "owner-alice",
      hears: { kinds: ["im"], directPeers: ["UCAROL"] },
    });
    world.fake.failNext({ method: "conversations.members", status: 500, times: 10 });
    world.fake.say({ channel: "DAC1", user: "UCAROL", text: "peer unreadable" });
    await world.settle();
    expect(idsOf(world, "peer unreadable")).toHaveLength(0);
    await world.stop();
  });

  test("a kind whose scope the token does not hold is not heard, and the check says what is missing", async () => {
    const world = await createTestWorld();
    const alice = await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "owner-alice",
      capabilities: ["public_channels", "people"],
    });
    const { scopeCheck } = await world.slack.connections.setListening(alice.id, "owner-alice", {
      kinds: ["public_channel", "private_channel"],
    });
    expect(scopeCheck.ok).toBe(false);
    expect(scopeCheck.text).toContain("groups:history");
    world.fake.say({ channel: "GPRIV1", user: "UCAROL", text: "no scope" });
    world.fake.say({ channel: "CGEN1", user: "UCAROL", text: "with scope" });
    await world.settle();
    expect(idsOf(world, "no scope")).toHaveLength(0);
    expect(idsOf(world, "with scope")).toHaveLength(1);
    await world.stop();
  });

  test("channels not listed, or excluded, are not heard", async () => {
    const world = await createTestWorld();
    await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "owner-alice",
      hears: {
        kinds: ["public_channel", "private_channel"],
        channels: ["GPRIV1"],
        excludeChannels: [],
      },
    });
    world.fake.say({ channel: "CGEN1", user: "UCAROL", text: "not on the list" });
    world.fake.say({ channel: "GPRIV1", user: "UCAROL", text: "on the list" });
    await world.settle();
    expect(idsOf(world, "not on the list")).toHaveLength(0);
    expect(idsOf(world, "on the list")).toHaveLength(1);
    await world.stop();
  });
});

describe("what the list says is checked again for what is not public", () => {
  test("a list wider than the truth: someone named who is not in the private channel gets nothing", async () => {
    const { world, alice, bob, alice2, bob2 } = await twoWorkspaces({ overbroadAudience: true });
    world.fake.say({ channel: "GPRIV1", user: "UCAROL", text: "members only" });
    world.fake.say({ channel: "DAC1", user: "UCAROL", text: "members of the pair only" });
    await world.settle();
    expect(idsOf(world, "members only").flatMap((item) => item.visibleTo)).toEqual([alice.id]);
    expect(idsOf(world, "members of the pair only").flatMap((item) => item.visibleTo)).toEqual([
      alice.id,
    ]);
    const everyone = world.delivered.flatMap((item) => item.visibleTo);
    for (const other of [bob, alice2, bob2]) expect(everyone).not.toContain(other.id);
    await world.stop();
  });

  test("when the person's own token cannot confirm it, nobody gets the message, and the project is told to backfill", async () => {
    const undelivered: { reason: string; identity: unknown; connectionIds: string[] }[] = [];
    const { world } = await twoWorkspaces({
      listen: {
        onUndelivered: (drop) =>
          void undelivered.push({
            reason: drop.reason,
            identity: drop.identity,
            connectionIds: drop.connections.map((pair) => pair.connectionId),
          }),
      },
    });
    world.fake.failNext({ method: "conversations.members", status: 500, times: 100 });
    world.fake.say({ channel: "GPRIV1", user: "UCAROL", text: "cannot confirm" });
    await world.settle();
    expect(idsOf(world, "cannot confirm")).toHaveLength(0);
    // Nobody could be confirmed in the conversation, so it is not named: only who to backfill for (Bob is not in it, and nobody can
    // tell him from somebody Slack could not answer for).
    expect(undelivered).toEqual([
      {
        reason: "membership_unverified",
        identity: null,
        connectionIds: ["A1:T1:UALICE", "A1:T1:UBOB"],
      },
    ]);
    expect(JSON.stringify(undelivered)).not.toContain("cannot confirm");
    await world.stop();
  });

  test("a pause made while the audience is being decided is honored", async () => {
    let pauseNow: (() => Promise<unknown>) | null = null;
    const world = await createTestWorld({
      slackOptions: {
        fetch: async (url, init) => {
          const answer = await current.fetch(url, init);
          if (String(url).includes("conversations.members") && pauseNow) {
            const run = pauseNow;
            pauseNow = null;
            await run();
          }
          return answer;
        },
      },
      onFake: (fake) => void (current = fake),
    });
    const alice = await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "owner-alice",
      hears: { kinds: ["private_channel"] },
    });
    pauseNow = () => world.slack.connections.pause(alice.id, "owner-alice");
    world.fake.say({ channel: "GPRIV1", user: "UCAROL", text: "paused meanwhile" });
    await world.settle();
    expect(idsOf(world, "paused meanwhile")).toHaveLength(0);
    await world.stop();
  });

  test("a message of another app is not this app's", async () => {
    const { world } = await twoWorkspaces();
    world.fake.say({ channel: "CGEN1", user: "UCAROL", text: "for app one" });
    await world.settle();
    world.delivered.length = 0;
    const payload = structuredClone(world.fake.emitted().at(-1)?.payload) as Record<
      string,
      unknown
    >;
    payload.api_app_id = "A2";
    payload.event_id = "EvOther";
    const event = payload.event as Record<string, unknown>;
    event.ts = "1.000001";
    expect(await world.slack.listener.receive("A1", payload)).toEqual({ status: "ignored" });
    expect(world.delivered).toHaveLength(0);
    await world.stop();
  });
});

describe("whoever asks must own the connection", () => {
  test("another person cannot change, pause, check or disconnect a connection", async () => {
    const { world, alice } = await twoWorkspaces();
    const stays = async () =>
      (await world.slack.connections.get(alice.id, "owner-alice")).listening.kinds;
    const before = await stays();
    await expect(
      world.slack.connections.setListening(alice.id, "owner-bob", { kinds: ["im"] }),
    ).rejects.toMatchObject({ kind: "not_found" });
    await expect(world.slack.connections.pause(alice.id, "owner-bob")).rejects.toMatchObject({
      kind: "not_found",
    });
    await expect(world.slack.connections.resume(alice.id, "owner-bob")).rejects.toMatchObject({
      kind: "not_found",
    });
    await expect(
      world.slack.connections.checkScopes(alice.id, "owner-bob", ["send"]),
    ).rejects.toMatchObject({ kind: "not_found" });
    await expect(world.slack.oauth.disconnect(alice.id, "owner-bob")).rejects.toMatchObject({
      kind: "not_found",
    });
    await expect(world.slack.connections.pause(alice.id, "")).rejects.toMatchObject({
      kind: "not_found",
    });
    expect(await stays()).toEqual(before);
    expect((await world.slack.connections.get(alice.id, "owner-alice")).status).toBe("active");
    await expect(world.slack.connections.get(alice.id, "owner-bob")).rejects.toMatchObject({
      kind: "not_found",
    });
    await world.stop();
  });
});

describe("the pure rules, one by one", () => {
  const connection = (
    id: string,
    status: SlackConnection["status"] = "active",
  ): SlackConnection => {
    const [appId = "", teamId = "", slackUserId = ""] = id.split(":");
    return {
      id,
      appId,
      teamId,
      slackUserId,
      ownerId: `owner-${slackUserId}`,
      status,
      scopes: ["channels:history", "groups:history", "im:history", "mpim:history"],
      listening: { kinds: ["public_channel", "private_channel", "im", "mpim"] },
      createdAt: 0,
      version: 1,
    };
  };
  const complete = (
    ...entries: { teamId: string; userId: string; isBot?: boolean }[]
  ): Authorizations => ({
    complete: true,
    entries: entries.map((entry) => ({ isBot: false, ...entry })),
  });

  test("a list read only in part names nobody", () => {
    const result = audienceOf({
      appId: "A1",
      authorizations: { complete: false, reason: "too_many_pages" },
      candidates: [connection("A1:T1:UALICE")],
    });
    expect(result).toEqual({ visibleTo: [], dropped: "visibility_unknown" });
  });

  test("a user id of another workspace names nobody here", () => {
    const result = audienceOf({
      appId: "A1",
      authorizations: complete({ teamId: "T2", userId: "UALICE" }),
      candidates: [connection("A1:T1:UALICE")],
    });
    expect(result.visibleTo).toEqual([]);
  });

  test("a bot authorization never names a person, even with the same user id", () => {
    const result = audienceOf({
      appId: "A1",
      authorizations: complete({ teamId: "T1", userId: "UALICE", isBot: true }),
      candidates: [connection("A1:T1:UALICE")],
    });
    expect(result.visibleTo).toEqual([]);
  });

  test("a connection that is not active is never named", () => {
    const result = audienceOf({
      appId: "A1",
      authorizations: complete(
        { teamId: "T1", userId: "UALICE" },
        { teamId: "T1", userId: "UBOB" },
      ),
      candidates: [connection("A1:T1:UALICE", "paused"), connection("A1:T1:UBOB", "needs_reauth")],
    });
    expect(result.visibleTo).toEqual([]);
  });

  test("a connection is named only by the exact app, workspace and person", () => {
    const result = audienceOf({
      appId: "A1",
      authorizations: complete({ teamId: "T1", userId: "UALICE" }),
      candidates: [
        connection("A1:T1:UALICE"),
        connection("A1:T1:UBOB"),
        connection("A2:T1:UALICE"),
      ],
    });
    expect(result.visibleTo.map((item) => item.id)).toEqual(["A1:T1:UALICE"]);
  });

  test("the listening rule keeps only who chose the conversation", () => {
    const quiet = {
      ...connection("A1:T1:UBOB"),
      listening: { kinds: ["public_channel" as const] },
    };
    const conversation = { id: "D1", kind: "im" as const };
    expect(standingOf(connection("A1:T1:UALICE"), conversation, ["UALICE", "UCAROL"])).toBe("in");
    expect(standingOf(quiet, conversation, ["UBOB", "UCAROL"])).toBe("not_listened");
  });

  test("a private conversation needs the person in the list of who is in it, and the list whole", () => {
    const alice = connection("A1:T1:UALICE");
    const private_ = { id: "G1", kind: "private_channel" as const };
    expect(standingOf(alice, private_, ["UALICE", "UBOB"])).toBe("in");
    expect(standingOf(alice, private_, ["UBOB"])).toBe("not_a_member");
    expect(standingOf(alice, private_, [])).toBe("not_a_member");
    expect(standingOf(alice, private_, null)).toBe("membership_unverified");
    // A public channel lists nobody: the list is not asked for and means nothing.
    expect(standingOf(alice, { id: "C1", kind: "public_channel" }, null)).toBe("in");
  });

  test("chosen peers bind direct conversations only, never a private channel", () => {
    const strict = {
      ...connection("A1:T1:UALICE"),
      listening: { kinds: ["private_channel" as const], directPeers: ["UBOB"] },
    };
    expect(standingOf(strict, { id: "G1", kind: "private_channel" }, ["UALICE", "UCAROL"])).toBe(
      "in",
    );
  });

  test("a direct conversation is heard only with the people the connection allows, and not when its members cannot be read", () => {
    const strict = {
      ...connection("A1:T1:UALICE"),
      listening: { kinds: ["im" as const, "mpim" as const], directPeers: ["UBOB"] },
    };
    const im = { id: "D1", kind: "im" as const };
    expect(standingOf(strict, im, ["UALICE", "UBOB"])).toBe("in");
    expect(standingOf(strict, im, ["UALICE", "UCAROL"])).toBe("direct_peer_not_allowed");
    expect(standingOf(strict, im, ["UALICE"])).toBe("direct_peer_not_allowed");
    expect(standingOf(strict, im, null)).toBe("membership_unverified");
    const group = { id: "M1", kind: "mpim" as const };
    expect(standingOf(strict, group, ["UALICE", "UBOB", "UCAROL"])).toBe("direct_peer_not_allowed");
    expect(standingOf(strict, group, ["UBOB", "UCAROL"])).toBe("not_a_member");
  });
});

describe("what a person can read and send", () => {
  test("a backfill read is visible to the connection that read it and nobody else", async () => {
    const { world, alice, bob } = await twoWorkspaces();
    world.fake.backdate({ channel: "CGEN1", user: "UCAROL", text: "old public" });
    const read = await (await world.slack.session(alice.id, "owner-alice")).read("CGEN1");
    expect(read.messages.map((message) => message.text)).toEqual(["old public"]);
    expect(read.visibleTo).toEqual([alice.id]);
    expect(read.visibleTo).not.toContain(bob.id);
    await world.stop();
  });

  test("a connection is reachable only by its owner", async () => {
    const { world, alice } = await twoWorkspaces();
    await expect(world.slack.session(alice.id, "owner-bob")).rejects.toMatchObject({
      kind: "not_found",
    });
    await expect(world.slack.sessionFor("owner-nobody")).rejects.toMatchObject({
      kind: "not_found",
    });
    await world.stop();
  });

  test("a tool acts for the principal's own connection and refuses one named by the model", async () => {
    const { world, alice } = await twoWorkspaces();
    world.fake.backdate({ channel: "GPRIV1", user: "UCAROL", text: "alice's secret" });
    const tool = createSlackReadTools(world.slack).find(
      (candidate) => candidate.name === "slack_read_recent",
    );
    if (!tool) throw new Error("tool missing");
    // Bob's tool call reads with bob's token: Slack answers like the channel does not exist, so nothing comes back.
    const asBob = await runTool(
      tool,
      { channel: "GPRIV1", workspace: "T1" },
      { principal: "owner-bob" },
    );
    expect(asBob).toMatchObject({ ok: true, output: { error: { reason: "not_readable" } } });
    expect(JSON.stringify(asBob)).not.toContain("alice's secret");
    // Alice reads her own.
    const asAlice = await runTool(
      tool,
      { channel: "GPRIV1", workspace: "T1" },
      { principal: "owner-alice" },
    );
    expect(JSON.stringify(asAlice)).toContain("alice's secret");
    // A connection id in the input is not an argument of any tool.
    expect(
      await runTool(
        tool,
        { channel: "GPRIV1", connectionId: alice.id },
        { principal: "owner-bob" },
      ),
    ).toMatchObject({ ok: false, reason: "bad_input" });
    // Without a principal nothing runs.
    expect(await runTool(tool, { channel: "GPRIV1" }, { principal: null })).toMatchObject({
      ok: false,
      reason: "forbidden",
    });
    await world.stop();
  });

  test("a person in two workspaces must say which, and can never reach the other person's", async () => {
    const { world } = await twoWorkspaces();
    await expect(world.slack.sessionFor("owner-alice")).rejects.toMatchObject({
      kind: "validation",
    });
    const session = await world.slack.sessionFor("owner-alice", "T2");
    expect(session.connection.teamId).toBe("T2");
    await world.stop();
  });
});

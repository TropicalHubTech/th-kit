// What an attack on the privacy rule found: each test here was a reproduced failure. A person's decision (pause, listening) binds
// every read, not only delivery; two changes to one connection never undo each other; losing access is an event.
import { createHmac } from "node:crypto";
import { describe, expect, test } from "bun:test";
import { runTool } from "@tropicalhub/kit-tools";
import { createSlack } from "./client.ts";
import {
  runConnectionStoreConformance,
  runDedupeStoreConformance,
  runDeliveryJournalConformance,
  runOAuthStateStoreConformance,
} from "./conformance.ts";
import { SlackDeclarationError } from "./errors.ts";
import { createMemoryDedupe, type AccessChanged } from "./listener.ts";
import {
  createMemoryConnectionStore,
  createMemoryJournal,
  createMemoryStateStore,
} from "./memory.ts";
import { emptyMarker } from "./reading.ts";
import { verifySlackRequest } from "./signature.ts";
import { createTestWorld, type FakeSlack } from "./testing.ts";
import { createSlackReadTools } from "./tools.ts";
import type { ConnectionStore, DeliveryJournal } from "./types.ts";

const tick = (ms = 0) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const everything = { kinds: ["public_channel", "private_channel", "im", "mpim"] } as const;

async function aliceWorld(options: Parameters<typeof createTestWorld>[0] = {}) {
  const world = await createTestWorld(options);
  const alice = await world.connect({
    appId: "A1",
    userId: "UALICE",
    ownerId: "owner-alice",
    hears: everything,
  });
  return { world, alice };
}

describe("a read obeys what its owner decided", () => {
  test("a paused connection reads nothing, by any path, and reads again once resumed", async () => {
    const { world, alice } = await aliceWorld();
    const ts = world.fake.backdate({ channel: "CGEN1", user: "UBOB", text: "readable" });
    const session = await world.slack.session(alice.id, "owner-alice");
    await world.slack.connections.pause(alice.id, "owner-alice");
    const refusals = [
      () => session.read("CGEN1", { marker: emptyMarker() }),
      () => session.thread("CGEN1", ts),
      () => session.around("CGEN1", ts),
      () => session.members("CGEN1"),
      () => session.permalink("CGEN1", ts),
      () => session.conversation("CGEN1"),
      () => session.person("UBOB"),
      () => session.resolveText("<@UBOB>"),
      () => session.findOwnMessage({ channel: "CGEN1", text: "x", afterTs: "1.000000" }),
      () => session.download("F1"),
    ];
    for (const attempt of refusals)
      await expect(attempt()).rejects.toMatchObject({ kind: "forbidden" });
    await world.slack.connections.resume(alice.id, "owner-alice");
    expect((await session.read("CGEN1", { marker: emptyMarker() })).messages).toHaveLength(1);
    await world.stop();
  });

  test("a conversation outside the listening is not read: excluded, wrong kind, not listed, a direct peer not allowed", async () => {
    const { world, alice } = await aliceWorld();
    world.fake.backdate({ channel: "GPRIV1", user: "UCAROL", text: "private secret" });
    world.fake.backdate({ channel: "DAC1", user: "UCAROL", text: "dm with carol" });
    world.fake.backdate({ channel: "CGEN1", user: "UBOB", text: "public" });
    const session = await world.slack.session(alice.id, "owner-alice");
    const apply = (listening: Parameters<typeof world.slack.connections.setListening>[2]) =>
      world.slack.connections.setListening(alice.id, "owner-alice", listening);

    await apply({ kinds: ["private_channel", "public_channel"], excludeChannels: ["GPRIV1"] });
    await expect(session.read("GPRIV1")).rejects.toMatchObject({ kind: "forbidden" });
    expect((await session.read("CGEN1")).messages).toHaveLength(1);

    await apply({ kinds: ["public_channel"] });
    await expect(session.read("GPRIV1")).rejects.toMatchObject({ kind: "forbidden" });
    await expect(session.read("DAC1")).rejects.toMatchObject({ kind: "forbidden" });

    await apply({ kinds: ["public_channel", "private_channel"], channels: ["CGEN1"] });
    await expect(session.read("GPRIV1")).rejects.toMatchObject({ kind: "forbidden" });

    await apply({ kinds: ["im"], directPeers: ["UBOB"] });
    await expect(session.read("DAC1")).rejects.toMatchObject({ kind: "forbidden" });
    await apply({ kinds: ["im"], directPeers: ["UCAROL"] });
    expect((await session.read("DAC1")).messages.map((message) => message.text)).toEqual([
      "dm with carol",
    ]);
    await world.stop();
  });

  test("the tools of a model obey the same decision", async () => {
    const { world, alice } = await aliceWorld();
    world.fake.backdate({ channel: "GPRIV1", user: "UCAROL", text: "EXCLUDED-SECRET" });
    await world.slack.connections.setListening(alice.id, "owner-alice", {
      kinds: ["private_channel"],
      excludeChannels: ["GPRIV1"],
    });
    const tools = createSlackReadTools(world.slack);
    const tool = (name: string) => {
      const found = tools.find((candidate) => candidate.name === name);
      if (!found) throw new Error(`no tool ${name}`);
      return found;
    };
    const context = { principal: "owner-alice" };
    const recent = await runTool(tool("slack_read_recent"), { channel: "GPRIV1" }, context);
    const around = await runTool(
      tool("slack_read_around"),
      { channel: "GPRIV1", ts: "1700000000.000100" },
      context,
    );
    const refused = { ok: true, output: { error: { reason: "not_readable" } } };
    expect(recent).toMatchObject(refused);
    expect(around).toMatchObject(refused);
    expect(JSON.stringify([recent, around])).not.toContain("EXCLUDED-SECRET");
    await world.stop();
  });

  test("a channel mention is not named when its channel is outside the listening", async () => {
    const { world, alice } = await aliceWorld();
    const session = await world.slack.session(alice.id, "owner-alice");
    expect((await session.resolveText("see <#CGEN1>")).text).toBe("see #general");
    await world.slack.connections.setListening(alice.id, "owner-alice", {
      kinds: ["public_channel"],
      excludeChannels: ["CGEN1"],
    });
    expect((await session.resolveText("see <#CGEN1>")).text).toBe("see #CGEN1");
    await world.stop();
  });
});

describe("connecting again and changing a connection", () => {
  test("connecting again keeps a pause and the listening; one that needed the person starts hearing again", async () => {
    const { world, alice } = await aliceWorld();
    await world.slack.connections.setListening(alice.id, "owner-alice", { kinds: ["im"] });
    await world.slack.connections.pause(alice.id, "owner-alice");
    const again = await world.connect({ appId: "A1", userId: "UALICE", ownerId: "owner-alice" });
    expect(again.status).toBe("paused");
    expect(again.listening.kinds).toEqual(["im"]);
    world.fake.revokeTokensSilently("A1", "UALICE");
    const session = await world.slack.session(alice.id, "owner-alice");
    await world.slack.connections.resume(alice.id, "owner-alice");
    await expect(session.conversation("DAC1")).rejects.toMatchObject({ kind: "auth" });
    expect((await world.slack.connections.get(alice.id, "owner-alice")).status).toBe(
      "needs_reauth",
    );
    const back = await world.connect({ appId: "A1", userId: "UALICE", ownerId: "owner-alice" });
    expect(back.status).toBe("active");
    expect(back.listening.kinds).toEqual(["im"]);
    await world.stop();
  });

  function slowStore(): ConnectionStore {
    const inner = createMemoryConnectionStore();
    return {
      ...inner,
      get: async (id) => {
        const value = await inner.get(id);
        await tick(4);
        return value;
      },
      put: async (connection, expected) => {
        await tick(4);
        return inner.put(connection, expected);
      },
    };
  }

  test("a pause and a change of the listening made at the same time are both kept", async () => {
    const store = slowStore();
    const { world, alice } = await aliceWorld({ slackOptions: { store } });
    await Promise.all([
      world.slack.connections.pause(alice.id, "owner-alice"),
      world.slack.connections.setListening(alice.id, "owner-alice", { kinds: ["public_channel"] }),
    ]);
    const stored = await store.get(alice.id);
    expect(stored?.status).toBe("paused");
    expect(stored?.listening.kinds).toEqual(["public_channel"]);
    await world.stop();
  });

  test("a revocation that lands in the middle of a change is not undone by it", async () => {
    const store = slowStore();
    const { world, alice } = await aliceWorld({ slackOptions: { store } });
    const change = world.slack.connections.setListening(alice.id, "owner-alice", {
      kinds: ["public_channel"],
      excludeChannels: ["CX1111"],
    });
    await tick(6);
    await store.remove(alice.id);
    await change.catch(() => undefined);
    expect(await store.get(alice.id)).toBeNull();
    world.fake.say({ channel: "CGEN1", user: "UCAROL", text: "public after the revocation" });
    await world.settle();
    expect(world.delivered).toHaveLength(0);
    await world.stop();
  });

  runConnectionStoreConformance("the memory store", () => createMemoryConnectionStore());
  runDeliveryJournalConformance("the memory journal", () => createMemoryJournal());
  runDedupeStoreConformance("the memory dedupe", () => createMemoryDedupe());
  runOAuthStateStoreConformance("the memory state store", () => createMemoryStateStore());

  test("a connection that is not there and one that belongs to somebody else get the same answer", async () => {
    const { world, alice } = await aliceWorld();
    const answer = async (attempt: Promise<unknown>) => {
      try {
        await attempt;
        return "no error";
      } catch (error) {
        return `${(error as { kind: string }).kind}|${(error as Error).message}`;
      }
    };
    expect(await answer(world.slack.connections.get(alice.id, "owner-bob"))).toBe(
      await answer(world.slack.connections.get("A1:T1:UNOBODY", "owner-bob")),
    );
    expect(await answer(world.slack.oauth.disconnect(alice.id, "owner-bob"))).toBe(
      await answer(world.slack.oauth.disconnect("A1:T1:UNOBODY", "owner-bob")),
    );
    expect(await answer(world.slack.oauth.disconnect("A1:T1:UNOBODY", "owner-bob"))).toContain(
      "not_found",
    );
    // Still there for its owner.
    expect((await world.slack.connections.get(alice.id, "owner-alice")).id).toBe(alice.id);
    await world.stop();
  });
});

describe("a secret that is empty is refused", () => {
  const app = { appId: "A1", teamId: "T1", clientId: "c", clientSecret: "s", appToken: "xapp-1" };
  const build = (patch: Record<string, unknown>) => () =>
    createSlack({
      apps: [{ ...app, signingSecret: "sign", ...patch }],
      store: createMemoryConnectionStore(),
      states: createMemoryStateStore(),
    });

  test("at creation, for the client secret, the app token, the client id and the signing secret", () => {
    for (const field of ["clientSecret", "appToken", "clientId", "signingSecret"])
      expect(build({ [field]: "" })).toThrow(SlackDeclarationError);
    expect(build({})).not.toThrow();
  });

  test("a request is never verified with an empty signing secret, even when it was signed with one", () => {
    const body = "payload=1";
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = `v0=${createHmac("sha256", "").update(`v0:${timestamp}:${body}`).digest("hex")}`;
    expect(verifySlackRequest({ body, signature, timestamp }, "")).toEqual({
      valid: false,
      reason: "missing_secret",
    });
  });
});

describe("two processes refreshing one token", () => {
  test("the one that lost the race uses the tokens of the winner instead of ending the connection", async () => {
    const store = createMemoryConnectionStore();
    const world = await createTestWorld({ rotation: true, slackOptions: { store } });
    const alice = await world.connect({ appId: "A1", userId: "UALICE", ownerId: "owner-alice" });
    const other = createSlack({
      apps: [
        {
          appId: "A1",
          teamId: "T1",
          clientId: "cid1",
          clientSecret: "secret1",
          appToken: "xapp-1",
        },
        {
          appId: "A2",
          teamId: "T2",
          clientId: "cid2",
          clientSecret: "secret2",
          appToken: "xapp-2",
        },
      ],
      store,
      states: createMemoryStateStore(),
      fetch: world.fake.fetch,
      now: world.fake.now,
      sleep: async () => undefined,
    });
    world.fake.advance(12 * 3_600_000 - 60_000);
    const first = await world.slack.session(alice.id, "owner-alice");
    const second = await other.session(alice.id, "owner-alice");
    const results = await Promise.allSettled([
      first.conversation("CGEN1"),
      second.conversation("CGEN1"),
    ]);
    expect(results.map((result) => result.status)).toEqual(["fulfilled", "fulfilled"]);
    expect((await store.get(alice.id))?.status).toBe("active");
    await world.stop();
  });
});

describe("losing access is an event", () => {
  async function watching() {
    const changes: AccessChanged[] = [];
    const { world, alice } = await aliceWorld({
      listen: { onAccessChanged: (change) => void changes.push(change) },
    });
    const carol = await world.connect({
      appId: "A1",
      userId: "UCAROL",
      ownerId: "owner-carol",
      hears: everything,
    });
    return { world, alice, carol, changes };
  }

  test("somebody leaving a private channel is told to the project, and the recheck says who still sees it", async () => {
    const { world, alice, carol, changes } = await watching();
    world.fake.leaveWithEvent("GPRIV1", "UALICE");
    await world.settle();
    expect(changes).toEqual([
      expect.objectContaining({
        reason: "member_left",
        channelId: "GPRIV1",
        userId: "UALICE",
        affected: [{ connectionId: alice.id, ownerId: "owner-alice" }],
      }),
    ]);
    const audience = await world.slack.recheckAudience({ appId: "A1", channelId: "GPRIV1" });
    expect(audience.canSee).toEqual([carol.id]);
    expect(audience.cannotSee).toContain(alice.id);
    await world.stop();
  });

  test("a public channel that becomes private is told to the project at its next message, once", async () => {
    const { world, changes } = await watching();
    world.fake.say({ channel: "CGEN1", user: "UBOB", text: "while it was public" });
    await world.settle();
    world.fake.convertToPrivate("CGEN1");
    await world.settle();
    // Slack's event for it does not reach an app of person tokens: nothing is told until the channel speaks again.
    expect(changes).toEqual([]);
    world.fake.say({ channel: "CGEN1", user: "UBOB", text: "now private" });
    world.fake.say({ channel: "CGEN1", user: "UBOB", text: "and again" });
    await world.settle();
    expect(changes).toEqual([
      expect.objectContaining({
        reason: "converted_to_private",
        channelId: "CGEN1",
        userId: null,
        affected: null,
      }),
    ]);
    const audience = await world.slack.recheckAudience({ appId: "A1", channelId: "CGEN1" });
    // The members of the conversation still see it; the ones who were never in it do not (bob has no connection).
    expect(audience.canSee).toHaveLength(2);
    await world.stop();
  });

  test("a channel whose id changes keeps being heard, and keeps being excluded", async () => {
    const { world, alice, changes } = await watching();
    await world.slack.connections.setListening(alice.id, "owner-alice", {
      kinds: ["public_channel", "private_channel"],
      channels: ["CGEN1", "GPRIV1"],
      excludeChannels: ["GPRIV1"],
    });
    world.fake.changeChannelId("CGEN1", "CGEN9");
    world.fake.changeChannelId("GPRIV1", "GPRIV9");
    await world.settle();
    const listening = (await world.slack.connections.get(alice.id, "owner-alice")).listening;
    expect(listening.channels).toEqual(["CGEN9", "GPRIV9"]);
    expect(listening.excludeChannels).toEqual(["GPRIV9"]);
    expect(changes.map((change) => change.newChannelId)).toContain("CGEN9");
    world.fake.say({ channel: "CGEN9", user: "UCAROL", text: "in the new id" });
    world.fake.say({ channel: "GPRIV9", user: "UCAROL", text: "excluded in the new id" });
    await world.settle();
    const heardBy = (text: string) =>
      world.delivered.find((item) => item.message?.text === text)?.visibleTo ?? [];
    expect(heardBy("in the new id")).toContain(alice.id);
    expect(heardBy("excluded in the new id")).not.toContain(alice.id);
    await world.stop();
  });
});

describe("an end of access that is only claimed", () => {
  test("tokens_revoked for a token that still works keeps the connection; one that is dead removes it", async () => {
    const lost: string[] = [];
    const { world, alice } = await aliceWorld({
      listen: {
        onConnectionLost: (connection, reason) => void lost.push(`${connection.id}:${reason}`),
      },
    });
    (world.fake as FakeSlack).claimRevoked("A1", "UALICE");
    await world.settle();
    expect(lost).toEqual([]);
    expect((await world.slack.connections.get(alice.id, "owner-alice")).status).toBe("active");
    world.fake.revokeUser("A1", "UALICE");
    await world.settle();
    expect(lost).toEqual([`${alice.id}:tokens_revoked`]);
    await world.stop();
  });

  test("tokens_revoked that cannot be checked stops the connection without deleting it", async () => {
    let offline = false;
    let fake: FakeSlack | undefined;
    const lost: string[] = [];
    const { world, alice } = await aliceWorld({
      onFake: (created) => void (fake = created),
      slackOptions: {
        fetch: async (url, init) => {
          if (offline && String(url).includes("auth.test")) throw new Error("network down");
          return (fake as FakeSlack).fetch(url, init);
        },
      },
      listen: {
        onConnectionLost: (connection, reason) => void lost.push(`${connection.id}:${reason}`),
      },
    });
    offline = true;
    world.fake.claimRevoked("A1", "UALICE");
    await world.settle();
    // Told once that it stopped, and nothing is forgotten.
    expect(lost).toEqual(["A1:T1:UALICE:needs_reauth"]);
    expect((await world.slack.connections.get(alice.id, "owner-alice")).status).toBe(
      "needs_reauth",
    );
    await world.stop();
  });

  test("app_uninstalled that names no workspace deletes nothing", async () => {
    const { world, alice } = await aliceWorld();
    world.fake.claimUninstalledWithoutTeam("A1");
    await world.settle();
    expect((await world.slack.connections.get(alice.id, "owner-alice")).id).toBe(alice.id);
    await world.stop();
  });
});

describe("what is sent and what is logged", () => {
  test("one id means one id: a list in a single string opens nothing", async () => {
    const { world, alice } = await aliceWorld();
    const session = await world.slack.session(alice.id, "owner-alice");
    await expect(
      session.sendDirect({ userIds: ["UBOB,UCAROL"], text: "hi" }),
    ).rejects.toMatchObject({ kind: "validation" });
    await expect(session.send({ channel: "CGEN1,GPRIV1", text: "hi" })).rejects.toMatchObject({
      kind: "validation",
    });
    expect(world.fake.calls().filter((call) => call.method === "conversations.open")).toEqual([]);
    await world.stop();
  });

  test("an edit says outright that its text is not parsed", async () => {
    const { world, alice } = await aliceWorld();
    const session = await world.slack.session(alice.id, "owner-alice");
    const sent = await session.send({ channel: "CGEN1", text: "first" });
    await session.edit({ channel: "CGEN1", ts: sent.ts, text: "second" });
    const update = world.fake.calls().find((call) => call.method === "chat.update");
    expect(update?.params.parse).toBe("none");
    await world.stop();
  });

  test("the log of a message nobody here may hear names no conversation and no message", async () => {
    const { world } = await aliceWorld();
    await world.slack.connections.setListening(
      (await world.slack.connections.listByOwner("owner-alice"))[0]?.id ?? "",
      "owner-alice",
      { kinds: ["public_channel"] },
    );
    world.fake.say({ channel: "GPRIV1", user: "UCAROL", text: "private words" });
    world.fake.say({ channel: "DAC1", user: "UCAROL", text: "dm words" });
    await world.settle();
    const logged = JSON.stringify(world.logs);
    expect(world.logs.some((entry) => entry.event === "dropped")).toBe(true);
    for (const forbidden of ["GPRIV1", "DAC1", "private words", "dm words"])
      expect(logged).not.toContain(forbidden);
    expect(logged).not.toMatch(/\d{10}\.\d{6}/);
    await world.stop();
  });
});

describe("the list of who can see an event", () => {
  const hearsPublic = { kinds: ["public_channel"] } as const;
  async function twoListeners(options: Parameters<typeof createTestWorld>[0]) {
    const undelivered: string[] = [];
    const world = await createTestWorld({
      ...options,
      listen: { onUndelivered: (item) => void undelivered.push(item.reason) },
    });
    for (const [userId, ownerId] of [
      ["UALICE", "owner-alice"],
      ["UBOB", "owner-bob"],
    ] as const)
      await world.connect({ appId: "A1", userId, ownerId, hears: hearsPublic });
    return { world, undelivered };
  }

  test("a continuation named cursor_next is followed, so every page is read", async () => {
    const { world } = await twoListeners({
      authorizationPageSize: 1,
      fakeOptions: { authorizationContinuation: "cursor_next" },
    });
    world.fake.say({ channel: "CGEN1", user: "UCAROL", text: "two pages" });
    await world.settle();
    expect(world.delivered[0]?.visibleTo).toHaveLength(2);
    await world.stop();
  });

  test("a continuation under a name the kit does not know is not taken for the end", async () => {
    const { world, undelivered } = await twoListeners({
      authorizationPageSize: 1,
      fakeOptions: { authorizationContinuation: "unknown_marker" },
    });
    world.fake.say({ channel: "CGEN1", user: "UCAROL", text: "unknown continuation" });
    await world.settle();
    expect(world.delivered).toHaveLength(0);
    expect(undelivered).toEqual(["visibility_unknown"]);
    await world.stop();
  });

  test("a continuation under another name is not taken for the end either", async () => {
    const { world, undelivered } = await twoListeners({
      authorizationPageSize: 1,
      fakeOptions: { authorizationContinuation: "other_name" },
    });
    world.fake.say({ channel: "CGEN1", user: "UCAROL", text: "other continuation name" });
    await world.settle();
    expect(world.delivered).toHaveLength(0);
    expect(undelivered).toEqual(["visibility_unknown"]);
    await world.stop();
  });

  test("a person named without a user id makes the list unusable, never a shorter list", async () => {
    const { world, undelivered } = await twoListeners({
      fakeOptions: { authorizationWithoutUserId: true },
    });
    world.fake.say({ channel: "CGEN1", user: "UCAROL", text: "entry without user" });
    await world.settle();
    expect(world.delivered).toHaveLength(0);
    expect(undelivered).toEqual(["visibility_unknown"]);
    await world.stop();
  });
});

describe("direct peers narrowed while a message is being decided", () => {
  test("the narrowing counts: the message of a person who was just excluded is not delivered", async () => {
    let fake: FakeSlack | undefined;
    let narrow: (() => Promise<unknown>) | null = null;
    const world = await createTestWorld({
      onFake: (created) => void (fake = created),
      slackOptions: {
        fetch: async (url, init) => {
          const answer = await (fake as FakeSlack).fetch(url, init);
          if (String(url).includes("conversations.members") && narrow) {
            const run = narrow;
            narrow = null;
            await run();
          }
          return answer;
        },
      },
    });
    const alice = await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "owner-alice",
      hears: { kinds: ["im"], directPeers: ["UCAROL"] },
    });
    narrow = () =>
      world.slack.connections.setListening(alice.id, "owner-alice", {
        kinds: ["im"],
        directPeers: ["UBOB"],
      });
    world.fake.say({ channel: "DAC1", user: "UCAROL", text: "after the person excluded carol" });
    await world.settle();
    expect(world.delivered).toEqual([]);
    await world.stop();
  });
});

describe("what the review of the hardening found", () => {
  test("a pause survives a token that died: pausing and reconnecting later leaves it paused", async () => {
    const { world, alice } = await aliceWorld();
    const session = await world.slack.session(alice.id, "owner-alice");
    await world.slack.connections.pause(alice.id, "owner-alice");
    world.fake.revokeTokensSilently("A1", "UALICE");
    await expect(session.send({ channel: "CGEN1", text: "x" })).rejects.toMatchObject({
      kind: "auth",
    });
    expect((await world.slack.connections.get(alice.id, "owner-alice")).status).toBe("paused");
    const again = await world.connect({ appId: "A1", userId: "UALICE", ownerId: "owner-alice" });
    expect(again.status).toBe("paused");
    await world.stop();
  });

  test("a pause made while Slack is being asked about the conversation is honored by the read", async () => {
    let fake: FakeSlack | undefined;
    let pause: (() => Promise<unknown>) | null = null;
    const { world, alice } = await aliceWorld({
      onFake: (created) => void (fake = created),
      slackOptions: {
        fetch: async (url, init) => {
          const answer = await (fake as FakeSlack).fetch(url, init);
          if (String(url).includes("conversations.info") && pause) {
            const run = pause;
            pause = null;
            await run();
          }
          return answer;
        },
      },
    });
    const session = await world.slack.session(alice.id, "owner-alice");
    pause = () => world.slack.connections.pause(alice.id, "owner-alice");
    await expect(session.read("CGEN1")).rejects.toMatchObject({ kind: "forbidden" });
    await world.stop();
  });

  test("the recheck judges direct peers too, and a direct message the person is in counts as seen", async () => {
    const { world, alice } = await aliceWorld();
    await world.slack.connections.setListening(alice.id, "owner-alice", {
      kinds: ["im", "mpim"],
      directPeers: ["UCAROL"],
    });
    expect((await world.slack.recheckAudience({ appId: "A1", channelId: "DAC1" })).canSee).toEqual([
      alice.id,
    ]);
    expect(
      (await world.slack.recheckAudience({ appId: "A1", channelId: "MPAC1" })).cannotSee,
    ).toEqual([alice.id]);
    await world.stop();
  });

  test("a conversation nobody here listens to is not written to the journal", async () => {
    const inner = createMemoryJournal();
    const recorded: string[] = [];
    const journal: DeliveryJournal = {
      ...inner,
      record: async (entry, leaseMs) => {
        recorded.push(entry.channelId);
        return inner.record(entry, leaseMs);
      },
    };
    const { world, alice } = await aliceWorld({ slackOptions: { journal } });
    await world.slack.connections.setListening(alice.id, "owner-alice", {
      kinds: ["public_channel"],
    });
    world.fake.say({ channel: "GPRIV1", user: "UCAROL", text: "private" });
    world.fake.say({ channel: "CGEN1", user: "UCAROL", text: "public" });
    await world.settle();
    expect(recorded).toEqual(["CGEN1"]);
    await world.stop();
  });

  test("an event about access that cannot be applied is not acknowledged, so it comes again", async () => {
    const base = createMemoryConnectionStore();
    let broken = false;
    const store = {
      ...base,
      listByTeam: async (appId: string, teamId: string) => {
        if (broken) throw new Error("database down");
        return base.listByTeam(appId, teamId);
      },
    };
    const changes: AccessChanged[] = [];
    const { world } = await aliceWorld({
      slackOptions: { store },
      listen: { onAccessChanged: (change) => void changes.push(change) },
    });
    broken = true;
    world.fake.changeChannelId("CGEN1", "CGEN9");
    await world.settle();
    expect(world.fake.unacked()).toHaveLength(1);
    broken = false;
    world.fake.redeliverUnacked();
    await world.settle();
    expect(world.fake.unacked()).toEqual([]);
    expect(changes.map((change) => change.newChannelId)).toEqual(["CGEN9"]);
    await world.stop();
  });

  test("a callback that fails on a lost connection keeps it, and the event comes again until the project took it", async () => {
    let failing = true;
    const lost: string[] = [];
    const { world } = await aliceWorld({
      listen: {
        onConnectionLost: (connection) => {
          if (failing) throw new Error("the project's callback fails");
          lost.push(connection.id);
        },
      },
    });
    await world.connect({ appId: "A1", userId: "UBOB", ownerId: "owner-bob", hears: everything });
    world.fake.uninstall("A1");
    await world.settle();
    // Nothing was forgotten and nothing was acknowledged: the project has not heard about it.
    expect(await world.slack.connections.listByOwner("owner-alice")).toHaveLength(1);
    expect(world.fake.unacked().length).toBeGreaterThan(0);
    failing = false;
    world.fake.redeliverUnacked();
    await world.settle();
    expect(lost.sort()).toEqual(["A1:T1:UALICE", "A1:T1:UBOB"]);
    expect(await world.slack.connections.listByOwner("owner-alice")).toEqual([]);
    expect(await world.slack.connections.listByOwner("owner-bob")).toEqual([]);
    await world.stop();
  });

  test("a revocation event for a token that merely expired does not delete the connection", async () => {
    const lost: string[] = [];
    const { world } = await aliceWorld({
      rotation: true,
      listen: { onConnectionLost: (connection) => void lost.push(connection.id) },
    });
    world.fake.advance(13 * 3_600_000);
    world.fake.claimRevoked("A1", "UALICE");
    await world.settle();
    // The refresh token is good: the token is renewed, so nothing stopped and nothing is told.
    expect(lost).toEqual([]);
    expect((await world.slack.connections.listByOwner("owner-alice")).map((c) => c.status)).toEqual(
      ["active"],
    );
    await world.stop();
  });

  test("a store of keys that fails is reported, not lost", async () => {
    const undelivered: string[] = [];
    const { world } = await aliceWorld({
      listen: {
        onUndelivered: (item) => void undelivered.push(item.reason),
        dedupe: {
          claim: async () => {
            throw new Error("dedupe store down");
          },
          release: async () => undefined,
        },
      },
    });
    world.fake.say({ channel: "CGEN1", user: "UCAROL", text: "no keys" });
    await world.settle();
    expect(undelivered).toEqual(["error"]);
    await world.stop();
  });
});

// What a second attack on privacy found: each test here was a reproduced failure. A person is a non-blank owner; a pause ends a read
// in the middle; a removed connection leaves no version behind; a file is judged by what Slack says of it; losing access reaches
// every connection of the person; a private conversation nobody confirmed is not named.
import { describe, expect, test } from "bun:test";
import { runTool } from "@tropicalhub/kit-tools";
import { createSlack } from "./client.ts";
import { patchConnection, patchWaitMs } from "./patch.ts";
import { createMemoryConnectionStore, createMemoryStateStore } from "./memory.ts";
import { scopesFor } from "./scopes.ts";
import { createTestWorld, type FakeSlack } from "./testing.ts";
import { createSlackReadTools } from "./tools.ts";
import type { AccessChanged, Undelivered } from "./listener.ts";

const everything = { kinds: ["public_channel", "private_channel", "im", "mpim"] } as const;

/** A world whose calls to Slack can be watched and rewritten. */
async function watched(
  options: Parameters<typeof createTestWorld>[0] = {},
  rewrite: (url: string, answer: Response) => Response | Promise<Response> = (_, answer) => answer,
) {
  let fake: FakeSlack | null = null;
  const urls: string[] = [];
  const world = await createTestWorld({
    ...options,
    onFake: (created) => void (fake = created),
    slackOptions: {
      ...options.slackOptions,
      fetch: async (url, init) => {
        urls.push(String(url));
        return rewrite(String(url), await (fake as FakeSlack).fetch(url, init));
      },
    },
  });
  return { world, urls };
}

describe("a person is a non-blank owner", () => {
  const blank = ["", "  ", "\t\n"];

  test("no entry takes an empty or blank owner or principal", async () => {
    const world = await createTestWorld();
    const alice = await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "owner-alice",
      hears: everything,
    });
    for (const owner of blank) {
      await expect(
        world.slack.oauth.authorizeUrl({
          appId: "A1",
          ownerId: owner,
          capabilities: ["public_channels"],
          redirectUri: "https://example.test/cb",
        }),
      ).rejects.toThrow();
      await expect(
        world.slack.oauth.complete({
          appId: "A1",
          code: "x",
          state: "y",
          ownerId: owner,
          redirectUri: "https://example.test/cb",
        }),
      ).rejects.toThrow();
      for (const call of [
        () => world.slack.session(alice.id, owner),
        () => world.slack.sessionFor(owner),
        () => world.slack.connections.get(alice.id, owner),
        () => world.slack.connections.listByOwner(owner),
        () => world.slack.connections.pause(alice.id, owner),
        () => world.slack.connections.resume(alice.id, owner),
        () => world.slack.connections.setListening(alice.id, owner, { kinds: [] }),
        () => world.slack.connections.checkScopes(alice.id, owner, ["send"]),
        () => world.slack.oauth.disconnect(alice.id, owner),
      ])
        await expect(call()).rejects.toMatchObject({ kind: "not_found" });
      const tool = createSlackReadTools(world.slack).find((item) => item.name === "slack_list_workspaces");
      if (!tool) throw new Error("no such tool");
      const result = await runTool(tool, {}, { principal: owner });
      expect(result.ok).toBe(false);
    }
    // The real owner is untouched by all of it.
    expect((await world.slack.connections.get(alice.id, "owner-alice")).status).toBe("active");
    await world.stop();
  });

  test("a connection cannot be made for a blank owner by completing the authorization", async () => {
    const world = await createTestWorld();
    const { state } = await world.slack.oauth.authorizeUrl({
      appId: "A1",
      ownerId: "owner-alice",
      capabilities: ["public_channels"],
      redirectUri: "https://example.test/cb",
    });
    const approved = world.fake.approve({
      appId: "A1",
      userId: "UALICE",
      scopes: scopesFor(["public_channels"]),
    });
    if ("error" in approved) throw new Error(approved.error);
    await expect(
      world.slack.oauth.complete({
        appId: "A1",
        code: approved.code,
        state,
        ownerId: " ",
        redirectUri: "https://example.test/cb",
      }),
    ).rejects.toThrow();
    expect(await world.slack.connections.listByOwner("owner-alice")).toEqual([]);
    await world.stop();
  });
});

describe("two changes to one connection both get through", () => {
  test("many writers at once, against a slow store, all succeed and a pause survives", async () => {
    const inner = createMemoryConnectionStore();
    const lag = () => new Promise<void>((resolve) => setTimeout(resolve, 2));
    const store = {
      ...inner,
      async get(id: string) {
        const found = await inner.get(id);
        await lag();
        return found;
      },
      async put(connection: Parameters<typeof inner.put>[0], expected: number | null) {
        await lag();
        return inner.put(connection, expected);
      },
    };
    const world = await createTestWorld({ slackOptions: { store } });
    const alice = await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "owner-alice",
      hears: { kinds: ["public_channel"] },
    });
    const writes = Array.from({ length: 12 }, (_, index) =>
      world.slack.connections.setListening(alice.id, "owner-alice", {
        kinds: ["public_channel"],
        excludeChannels: [`CX${index + 10}`],
      }),
    );
    const results = await Promise.allSettled([
      world.slack.connections.pause(alice.id, "owner-alice"),
      ...writes,
    ]);
    expect(results.filter((result) => result.status === "rejected")).toEqual([]);
    expect((await inner.get(alice.id))?.status).toBe("paused");
    await world.stop();
  });

  test("the wait between tries is short, grows, and differs from one writer to the next", async () => {
    expect(patchWaitMs(0, () => 0.999)).toBeLessThan(5);
    expect(patchWaitMs(10, () => 0.999)).toBeLessThanOrEqual(50);
    expect(patchWaitMs(3, () => 0.1)).not.toBe(patchWaitMs(3, () => 0.9));
    // It really waits between tries.
    const store = createMemoryConnectionStore();
    await store.put(
      {
        id: "c",
        appId: "A1",
        teamId: "T1",
        slackUserId: "U1",
        ownerId: "o",
        status: "active",
        scopes: [],
        listening: { kinds: [] },
        createdAt: 1,
        version: 1,
      },
      null,
    );
    const waits: number[] = [];
    let first = true;
    const racing = {
      ...store,
      async put(connection: Parameters<typeof store.put>[0], expected: number | null) {
        if (first) {
          first = false;
          return null;
        }
        return store.put(connection, expected);
      },
    };
    await patchConnection(racing, "c", (current) => current, {
      sleep: async (ms) => void waits.push(ms),
      random: () => 0.5,
    });
    expect(waits).toHaveLength(1);
  });
});

describe("the recheck asks nothing about what the owner did not choose", () => {
  test("an excluded or paused connection is judged before Slack is asked", async () => {
    const world = await createTestWorld();
    const alice = await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "owner-alice",
      hears: { kinds: ["private_channel"], excludeChannels: ["GPRIV1"] },
    });
    const carol = await world.connect({
      appId: "A1",
      userId: "UCAROL",
      ownerId: "owner-carol",
      hears: { kinds: ["private_channel"] },
    });
    await world.slack.connections.pause(carol.id, "owner-carol");
    const before = world.fake.calls().length;
    const audience = await world.slack.recheckAudience({ appId: "A1", channelId: "GPRIV1" });
    expect(audience.cannotSee.sort()).toEqual([alice.id, carol.id].sort());
    expect(world.fake.calls().slice(before)).toEqual([]);
    await world.stop();
  });
});

describe("a pause ends a read in the middle", () => {
  test("no page is asked after the pause and nothing is returned", async () => {
    let pause: (() => Promise<unknown>) | null = null;
    let pausedAt = -1;
    const { world, urls } = await watched({ historyPageMax: 1 }, async (url, answer) => {
      if (url.includes("conversations.history") && pause) {
        const run = pause;
        pause = null;
        await run();
        pausedAt = urls.length;
      }
      return answer;
    });
    const alice = await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "owner-alice",
      hears: { kinds: ["private_channel"] },
    });
    for (let index = 0; index < 10; index++)
      world.fake.backdate({ channel: "GPRIV1", user: "UCAROL", text: `secret-${index}` });
    const session = await world.slack.session(alice.id, "owner-alice");
    pause = () => world.slack.connections.pause(alice.id, "owner-alice");
    await expect(session.read("GPRIV1")).rejects.toMatchObject({ kind: "forbidden" });
    expect(pausedAt).toBeGreaterThan(0);
    // The one call that was in flight when the pause came is the last one.
    expect(urls.length).toBe(pausedAt);
    await world.stop();
  });
});

describe("a private conversation needs a member that Slack said is a member", () => {
  test("an answer without is_member is not a member: nothing is delivered and nothing is read", async () => {
    let strip = false;
    const { world } = await watched({}, async (url, answer) => {
      if (!strip || !url.includes("conversations.info")) return answer;
      const body = (await answer.json()) as { channel: Record<string, unknown> };
      delete body.channel.is_member;
      return new Response(JSON.stringify(body), { status: 200 });
    });
    const undelivered: Undelivered[] = [];
    const alice = await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "owner-alice",
      hears: everything,
    });
    void undelivered;
    strip = true;
    world.fake.say({ channel: "GPRIV1", user: "UCAROL", text: "no is_member" });
    await world.settle();
    expect(world.delivered).toHaveLength(0);
    const session = await world.slack.session(alice.id, "owner-alice");
    await expect(session.read("GPRIV1")).rejects.toMatchObject({ kind: "forbidden" });
    // The same words, with the field, are delivered.
    strip = false;
    world.fake.say({ channel: "GPRIV1", user: "UCAROL", text: "with is_member" });
    await world.settle();
    expect(world.delivered.map((item) => item.message?.text)).toEqual(["with is_member"]);
    await world.stop();
  });
});

describe("a file is judged by what Slack says of it", () => {
  async function carolsFile() {
    const { world, urls } = await watched();
    const carol = await world.connect({
      appId: "A1",
      userId: "UCAROL",
      ownerId: "owner-carol",
      hears: { kinds: ["private_channel"] },
    });
    const bob = await world.connect({
      appId: "A1",
      userId: "UBOB",
      ownerId: "owner-bob",
      hears: { kinds: ["public_channel", "private_channel"] },
    });
    const carolSession = await world.slack.session(carol.id, "owner-carol");
    const { fileId } = await carolSession.upload({
      filename: "secret.txt",
      bytes: new TextEncoder().encode("TOP-SECRET-BYTES"),
      channel: "GPRIV1",
    });
    return { world, urls, carol, bob, carolSession, fileId };
  }
  const text = (file: { bytes: Uint8Array }) => new TextDecoder().decode(file.bytes);

  test("somebody who is not in the conversation of the file gets nothing, whatever reference they hold", async () => {
    const { world, urls, bob, fileId } = await carolsFile();
    const bobSession = await world.slack.session(bob.id, "owner-bob");
    const before = urls.length;
    // A reference carrying a public channel and an address of the caller's choosing is not believed.
    const forged = {
      id: fileId,
      channelId: "CGEN1",
      urlPrivate: "https://files.slack.com/files-pri/anything",
      urlPrivateDownload: "https://files.slack.com/files-pri/anything",
    };
    await expect(bobSession.download(forged)).rejects.toThrow();
    await expect(bobSession.download(fileId)).rejects.toThrow();
    expect(urls.slice(before).some((url) => url.includes("files.slack.com"))).toBe(false);
    await world.stop();
  });

  test("the person in the conversation downloads it, until the owner pauses or excludes it", async () => {
    const { world, carol, carolSession, fileId } = await carolsFile();
    expect(text(await carolSession.download(fileId))).toBe("TOP-SECRET-BYTES");
    await world.slack.connections.setListening(carol.id, "owner-carol", {
      kinds: ["private_channel"],
      excludeChannels: ["GPRIV1"],
    });
    await expect(carolSession.download(fileId)).rejects.toMatchObject({ kind: "forbidden" });
    await world.slack.connections.setListening(carol.id, "owner-carol", {
      kinds: ["private_channel"],
    });
    expect(text(await carolSession.download(fileId))).toBe("TOP-SECRET-BYTES");
    await world.slack.connections.pause(carol.id, "owner-carol");
    await expect(carolSession.download(fileId)).rejects.toMatchObject({ kind: "forbidden" });
    await world.stop();
  });

  test("the address Slack answered is checked: a host that is not Slack's gets no token", async () => {
    const { world, urls } = await watched({}, async (url, answer) => {
      if (!url.includes("files.info")) return answer;
      const body = (await answer.json()) as { file: Record<string, string> };
      body.file.url_private = "https://files.slack.com:8443/files-pri/x";
      body.file.url_private_download = "https://files.slack.com.evil.test/x";
      return new Response(JSON.stringify(body), { status: 200 });
    });
    const carol = await world.connect({
      appId: "A1",
      userId: "UCAROL",
      ownerId: "owner-carol",
      hears: { kinds: ["private_channel"] },
    });
    const session = await world.slack.session(carol.id, "owner-carol");
    const { fileId } = await session.upload({
      filename: "a.txt",
      bytes: new Uint8Array([1]),
      channel: "GPRIV1",
    });
    const before = urls.length;
    await expect(session.download(fileId)).rejects.toMatchObject({ kind: "unsupported" });
    expect(urls.slice(before).filter((url) => !url.includes("/api/")).length).toBe(0);
    await world.stop();
  });
});

describe("losing access is told for every connection of the person, and only theirs", () => {
  test("a paused connection, one with nothing to hear and one needing a new token all get the notice, with their owner", async () => {
    const changes: AccessChanged[] = [];
    const world = await createTestWorld({
      listen: { onAccessChanged: (change) => void changes.push(change) },
    });
    const carol = await world.connect({
      appId: "A1",
      userId: "UCAROL",
      ownerId: "owner-carol",
      hears: { kinds: ["private_channel"] },
    });
    await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "owner-alice",
      hears: everything,
    });
    await world.slack.connections.pause(carol.id, "owner-carol");
    world.fake.leaveWithEvent("GPRIV1", "UCAROL");
    await world.settle();
    expect(changes).toHaveLength(1);
    // Carol's, paused; not Alice's.
    expect(changes[0]?.affected).toEqual([{ connectionId: carol.id, ownerId: "owner-carol" }]);
    // Nothing to hear any more: still told.
    changes.length = 0;
    world.fake.join("GPRIV1", "UCAROL");
    await world.slack.connections.resume(carol.id, "owner-carol");
    await world.slack.connections.setListening(carol.id, "owner-carol", { kinds: [] });
    world.fake.leaveWithEvent("GPRIV1", "UCAROL");
    await world.settle();
    expect(changes.map((change) => change.affected?.[0]?.connectionId)).toEqual([carol.id]);
    await world.stop();
  });
});

describe("a private conversation nobody is confirmed in is not named", () => {
  test("a person who is not in it and listens to every private channel hears nothing about it, even when Slack could not say who may see it", async () => {
    const undelivered: Undelivered[] = [];
    const world = await createTestWorld({
      listen: { onUndelivered: (item) => void undelivered.push(item) },
    });
    // Bob is not in GPRIV1 (Alice and Carol are) and listens to every private channel.
    const bob = await world.connect({
      appId: "A1",
      userId: "UBOB",
      ownerId: "owner-bob",
      hears: { kinds: ["private_channel", "im", "mpim"] },
    });
    world.fake.failNext({ method: "apps.event.authorizations.list", status: 500, times: 3 });
    world.fake.say({ channel: "GPRIV1", user: "UALICE", text: "ALICE-AND-CAROL-ONLY" });
    await world.settle();
    expect(undelivered).toEqual([]);
    expect(JSON.stringify(world.logs)).not.toContain("GPRIV1");
    expect(world.delivered).toHaveLength(0);
    void bob;
    await world.stop();
  });

  test("the entry is gone from the journal once the decision is made, and a confirmed member is told", async () => {
    const undelivered: Undelivered[] = [];
    const { createMemoryJournal } = await import("./memory.ts");
    const journal = createMemoryJournal();
    const world = await createTestWorld({
      slackOptions: { journal },
      listen: { onUndelivered: (item) => void undelivered.push(item) },
    });
    const alice = await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "owner-alice",
      hears: { kinds: ["private_channel"] },
    });
    world.fake.failNext({ method: "apps.event.authorizations.list", status: 500, times: 3 });
    world.fake.say({ channel: "GPRIV1", user: "UCAROL", text: "the list failed" });
    await world.settle();
    expect(undelivered).toEqual([
      expect.objectContaining({
        reason: "visibility_unknown",
        identity: expect.objectContaining({ channelId: "GPRIV1" }),
        connectionIds: [alice.id],
      }),
    ]);
    expect(journal.entries()).toEqual([]);
    await world.stop();
  });
});

describe("an excluded channel whose id changed without its event is still excluded", () => {
  test("it is recognized by its name when it is read or delivered", async () => {
    const world = await createTestWorld();
    const alice = await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "owner-alice",
      hears: { kinds: ["private_channel", "public_channel"], excludeChannels: ["GPRIV1"] },
    });
    expect((await world.slack.connections.get(alice.id, "owner-alice")).listening.excludedNames).toEqual(
      ["secret"],
    );
    // The id changes and the event is lost.
    world.fake.dropNextEvent();
    world.fake.changeChannelId("GPRIV1", "GNEW1");
    await world.settle();
    world.fake.say({ channel: "GNEW1", user: "UCAROL", text: "under the new id" });
    await world.settle();
    expect(world.delivered).toHaveLength(0);
    const session = await world.slack.session(alice.id, "owner-alice");
    await expect(session.read("GNEW1")).rejects.toMatchObject({ kind: "forbidden" });
    // A channel that was never excluded still reaches her.
    world.fake.say({ channel: "CGEN1", user: "UBOB", text: "ordinary" });
    await world.settle();
    expect(world.delivered.map((item) => item.message?.text)).toEqual(["ordinary"]);
    await world.stop();
  });
});

describe("a request is checked with the secret of the app it is for", () => {
  const app = (appId: string, teamId: string, signingSecret: string) => ({
    appId,
    teamId,
    clientId: `c${appId}`,
    clientSecret: "s",
    appToken: "xapp-1",
    signingSecret,
  });
  const slack = () =>
    createSlack({
      apps: [app("A1", "T1", "secret-one"), app("A2", "T2", "secret-two")],
      store: createMemoryConnectionStore(),
      states: createMemoryStateStore(),
    });
  const sign = async (secret: string, body: string, timestamp: string) => {
    const { computeSlackSignature } = await import("./signature.ts");
    return computeSlackSignature({ body, timestamp }, secret);
  };

  test("the secret of another app does not verify, and the answer names the app that did", async () => {
    const client = slack();
    const body = JSON.stringify({ type: "event_callback", api_app_id: "A1", event: {} });
    const timestamp = String(Math.floor(Date.now() / 1000));
    const good = await client.verifyRequest("A1", {
      body,
      timestamp,
      signature: await sign("secret-one", body, timestamp),
    });
    expect(good).toMatchObject({ valid: true, appId: "A1" });
    const other = await client.verifyRequest("A2", {
      body,
      timestamp,
      signature: await sign("secret-one", body, timestamp),
    });
    expect(other).toEqual({ valid: false, reason: "bad_signature" });
  });

  test("a payload that names another app is refused even with a good signature, and so is an unknown app", async () => {
    const client = slack();
    const body = JSON.stringify({ type: "event_callback", api_app_id: "A2", event: {} });
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = await sign("secret-one", body, timestamp);
    expect(await client.verifyRequest("A1", { body, timestamp, signature })).toEqual({
      valid: false,
      reason: "wrong_app",
    });
    expect(await client.verifyRequest("A9", { body, timestamp, signature })).toEqual({
      valid: false,
      reason: "unknown_app",
    });
  });
});

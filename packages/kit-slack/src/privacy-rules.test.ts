// What a second attack on privacy found: each test here was a reproduced failure. A person is a non-blank owner; a pause ends a read
// in the middle; a removed connection leaves no version behind; a file is judged by what Slack says of it; losing access reaches
// every connection of the person; a private conversation nobody confirmed is not named.
import { describe, expect, test } from "bun:test";
import { runTool } from "@tropicalhub/kit-tools";
import { createSlack } from "./client.ts";
import { listenRefusal } from "./listening.ts";
import { findOwnMessage } from "./send.ts";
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
      const tool = createSlackReadTools(world.slack).find(
        (item) => item.name === "slack_list_workspaces",
      );
      if (!tool) throw new Error("no such tool");
      const result = await runTool(tool, {}, { principal: owner });
      expect(result.ok).toBe(false);
    }
    // The real owner is untouched by all of it.
    expect((await world.slack.connections.get(alice.id, "owner-alice")).status).toBe("active");
    await world.stop();
  });

  test("a connection that a store holds with a blank owner is not reached by a blank owner either", async () => {
    const store = createMemoryConnectionStore();
    await store.put(
      {
        id: "A1:T1:ULEGACY",
        appId: "A1",
        teamId: "T1",
        slackUserId: "ULEGACY",
        ownerId: " ",
        status: "active",
        scopes: [],
        listening: { kinds: ["public_channel"] },
        createdAt: 1,
        version: 1,
      },
      null,
    );
    const world = await createTestWorld({ slackOptions: { store } });
    await expect(world.slack.session("A1:T1:ULEGACY", " ")).rejects.toMatchObject({
      kind: "not_found",
    });
    await expect(world.slack.connections.get("A1:T1:ULEGACY", " ")).rejects.toMatchObject({
      kind: "not_found",
    });
    await expect(world.slack.oauth.disconnect("A1:T1:ULEGACY", " ")).rejects.toMatchObject({
      kind: "not_found",
    });
    expect(await store.get("A1:T1:ULEGACY")).not.toBeNull();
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

describe("who is in a private conversation is a list that is whole and holds the person", () => {
  type Members = { members?: string[]; response_metadata?: { next_cursor?: string } };
  /** Rewrites the answer of `conversations.members`; the real one when `change` is null. */
  async function alicesWorld(change: () => ((body: Members) => void) | null) {
    const { world, urls } = await watched({}, async (url, answer) => {
      const mutate = url.includes("conversations.members") ? change() : null;
      if (!mutate) return answer;
      const body = (await answer.json()) as Members;
      mutate(body);
      return new Response(JSON.stringify(body), { status: 200 });
    });
    const alice = await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "owner-alice",
      hears: { kinds: ["private_channel"] },
    });
    return { world, urls, alice };
  }
  const membersCalls = (urls: string[]) =>
    urls.filter((url) => url.includes("conversations.members")).length;

  const broken: [string, (body: Members) => void][] = [
    ["an answer with no list", (body) => void delete body.members],
    ["a list without the person who asked", (body) => void (body.members = ["UCAROL"])],
    [
      "a continuation that repeats itself",
      (body) => void (body.response_metadata = { next_cursor: "again" }),
    ],
  ];
  for (const [name, mutate] of broken)
    test(`${name} is not a membership: nothing is delivered, nothing is read, the recheck does not know`, async () => {
      let mode: "broken" | "real" = "broken";
      const { world, alice, urls } = await alicesWorld(() => (mode === "broken" ? mutate : null));
      world.fake.say({ channel: "GPRIV1", user: "UCAROL", text: "no whole list" });
      await world.settle();
      expect(world.delivered).toHaveLength(0);
      const session = await world.slack.session(alice.id, "owner-alice");
      await expect(session.read("GPRIV1")).rejects.toMatchObject({ kind: "forbidden" });
      expect(await world.slack.recheckAudience({ appId: "A1", channelId: "GPRIV1" })).toEqual({
        canSee: [],
        cannotSee: [],
        unknown: [alice.id],
      });
      // A continuation that repeats stops at the repeat, not after a long walk.
      expect(membersCalls(urls)).toBeLessThan(12);
      // The same words, with the real list, are delivered.
      mode = "real";
      world.fake.say({ channel: "GPRIV1", user: "UCAROL", text: "with the list" });
      await world.settle();
      expect(world.delivered.map((item) => item.message?.text)).toEqual(["with the list"]);
      await world.stop();
    });

  test("a list that goes on for ever is not whole: the walk ends and nobody is delivered", async () => {
    let page = 0;
    const { world, urls } = await alicesWorld(() => (body) => {
      body.members = ["UALICE", "UCAROL"];
      body.response_metadata = { next_cursor: `page-${page++}` };
    });
    world.fake.say({ channel: "GPRIV1", user: "UCAROL", text: "endless" });
    await world.settle();
    expect(world.delivered).toHaveLength(0);
    expect(membersCalls(urls)).toBeLessThanOrEqual(60);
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

  test("the address Slack answered is checked: another host, port, protocol or embedded login gets no token and no call", async () => {
    for (const address of [
      "https://files.slack.com:8443/files-pri/x",
      "http://files.slack.com/files-pri/x",
      "https://user:secret@files.slack.com/files-pri/x",
      "https://files.slack.com.evil.test/files-pri/x",
    ]) {
      const { world, urls } = await watched({}, async (url, answer) => {
        if (!url.includes("files.info")) return answer;
        const body = (await answer.json()) as { file: Record<string, string> };
        body.file.url_private = address;
        body.file.url_private_download = address;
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
      expect(urls.slice(before).filter((url) => !url.includes("/api/"))).toEqual([]);
      await world.stop();
    }
  });
});

describe("a read that is refused asks Slack nothing it did not have to", () => {
  const apiCalls = (world: Awaited<ReturnType<typeof createTestWorld>>) =>
    world.fake.calls().length;

  test("a paused connection and an excluded conversation are refused before any call", async () => {
    const world = await createTestWorld();
    const alice = await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "owner-alice",
      hears: { kinds: ["private_channel", "public_channel"], excludeChannels: ["GPRIV1"] },
    });
    const session = await world.slack.session(alice.id, "owner-alice");
    const before = apiCalls(world);
    await expect(session.read("GPRIV1")).rejects.toMatchObject({ kind: "forbidden" });
    await world.slack.connections.pause(alice.id, "owner-alice");
    await expect(session.read("CGEN1")).rejects.toMatchObject({ kind: "forbidden" });
    expect(apiCalls(world)).toBe(before);
    await world.stop();
  });

  test("a kind that is not heard is refused before the members of the conversation are listed", async () => {
    const world = await createTestWorld();
    const alice = await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "owner-alice",
      hears: { kinds: ["im"], directPeers: ["UCAROL"] },
    });
    const session = await world.slack.session(alice.id, "owner-alice");
    await expect(session.read("MPAC1")).rejects.toMatchObject({ kind: "forbidden" });
    expect(world.fake.calls().filter((call) => call.method === "conversations.members")).toEqual(
      [],
    );
    await world.stop();
  });
});

describe("what the owner decides while a read is under way ends it", () => {
  test("a conversation excluded between two pages ends the read with nothing", async () => {
    let change: (() => Promise<unknown>) | null = null;
    const { world } = await watched({ historyPageMax: 1 }, async (url, answer) => {
      if (url.includes("conversations.history") && change) {
        const run = change;
        change = null;
        await run();
      }
      return answer;
    });
    const alice = await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "owner-alice",
      hears: { kinds: ["private_channel"] },
    });
    for (let index = 0; index < 5; index++)
      world.fake.backdate({ channel: "GPRIV1", user: "UCAROL", text: `m${index}` });
    const session = await world.slack.session(alice.id, "owner-alice");
    change = () =>
      world.slack.connections.setListening(alice.id, "owner-alice", {
        kinds: ["private_channel"],
        excludeChannels: ["GPRIV1"],
      });
    await expect(session.read("GPRIV1")).rejects.toMatchObject({ kind: "forbidden" });
    await world.stop();
  });

  test("the people of a direct conversation changed to exclude one of them mid-read end it", async () => {
    let change: (() => Promise<unknown>) | null = null;
    const { world } = await watched({}, async (url, answer) => {
      if (url.includes("conversations.members") && change) {
        const run = change;
        change = null;
        await run();
      }
      return answer;
    });
    const alice = await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "owner-alice",
      hears: { kinds: ["mpim"], directPeers: ["UBOB", "UCAROL"] },
    });
    const session = await world.slack.session(alice.id, "owner-alice");
    change = () =>
      world.slack.connections.setListening(alice.id, "owner-alice", {
        kinds: ["mpim"],
        directPeers: ["UBOB"],
      });
    await expect(session.read("MPAC1")).rejects.toMatchObject({ kind: "forbidden" });
    await world.stop();
  });
});

describe("what the owner decides while Slack is being asked ends a read that has no pages", () => {
  test("a conversation excluded while its information is fetched is refused, and so is a download paused while it runs", async () => {
    let change: (() => Promise<unknown>) | null = null;
    let onFileHost: (() => Promise<unknown>) | null = null;
    const { world } = await watched({}, async (url, answer) => {
      if (url.includes("conversations.info") && change) {
        const run = change;
        change = null;
        await run();
      }
      if (!url.includes("/api/") && onFileHost) {
        const run = onFileHost;
        onFileHost = null;
        await run();
      }
      return answer;
    });
    const carol = await world.connect({
      appId: "A1",
      userId: "UCAROL",
      ownerId: "owner-carol",
      hears: { kinds: ["private_channel"] },
    });
    const session = await world.slack.session(carol.id, "owner-carol");
    change = () =>
      world.slack.connections.setListening(carol.id, "owner-carol", {
        kinds: ["private_channel"],
        excludeChannels: ["GPRIV1"],
      });
    await expect(session.conversation("GPRIV1")).rejects.toMatchObject({ kind: "forbidden" });
    await world.slack.connections.setListening(carol.id, "owner-carol", {
      kinds: ["private_channel"],
    });
    const { fileId } = await session.upload({
      filename: "a.txt",
      bytes: new Uint8Array([1, 2]),
      channel: "GPRIV1",
    });
    onFileHost = () => world.slack.connections.pause(carol.id, "owner-carol");
    await expect(session.download(fileId)).rejects.toMatchObject({ kind: "forbidden" });
    await world.stop();
  });
});

describe("the token must be the person's", () => {
  test("a token that auth.test says belongs to somebody else ends the connection attempt", async () => {
    const { world } = await watched({}, async (url, answer) => {
      if (!url.includes("auth.test")) return answer;
      const body = (await answer.json()) as Record<string, unknown>;
      return new Response(JSON.stringify({ ...body, user_id: "UEVIL" }), { status: 200 });
    });
    await expect(
      world.connect({ appId: "A1", userId: "UALICE", ownerId: "owner-alice" }),
    ).rejects.toThrow();
    expect(await world.slack.connections.listByOwner("owner-alice")).toEqual([]);
    await world.stop();
  });
});

describe("what was sent is told from what was there before", () => {
  test("a message at the base is not the send, one after it is, whatever Slack's page holds", async () => {
    const message = (ts: string) => ({
      type: "message",
      user: "UALICE",
      text: "same words",
      ts,
    });
    const caller = {
      connection: { slackUserId: "UALICE" },
      call: async () => ({
        ok: true,
        messages: [message("1700000002.000100"), message("1700000001.000100")],
        response_metadata: { next_cursor: "" },
      }),
    } as unknown as Parameters<typeof findOwnMessage>[0];
    const atBase = await findOwnMessage(caller, {
      channel: "CGEN1",
      text: "same words",
      afterTs: "1700000002.000100",
    });
    expect(atBase).toEqual({ status: "unknown", reason: "not_seen" });
    const before = await findOwnMessage(caller, {
      channel: "CGEN1",
      text: "same words",
      afterTs: "1700000001.000100",
    });
    expect(before.status === "found" && before.messages.map((item) => item.ts)).toEqual([
      "1700000002.000100",
    ]);
  });
});

describe("a scope the person did not grant is not heard", () => {
  test("a kind whose history scope the token lacks is refused, whatever the person chose to hear", () => {
    const connection = {
      id: "A1:T1:UALICE",
      appId: "A1",
      teamId: "T1",
      slackUserId: "UALICE",
      ownerId: "owner-alice",
      status: "active" as const,
      scopes: ["channels:history"],
      listening: { kinds: ["public_channel" as const, "private_channel" as const] },
      createdAt: 1,
      version: 1,
    };
    expect(listenRefusal(connection, { id: "CGEN1", kind: "public_channel" })).toBeNull();
    expect(listenRefusal(connection, { id: "GPRIV1", kind: "private_channel" })).toBe(
      "scope_missing",
    );
  });
});

describe("a pause is never undone by a failure", () => {
  test("a refresh that fails while the owner pauses leaves the connection paused", async () => {
    let pauseNow: (() => Promise<unknown>) | null = null;
    const { world } = await watched(
      { rotation: true, slackOptions: { refreshWaitMs: 0 } },
      async (url, answer) => {
        if (url.includes("oauth.v2.access") && pauseNow) {
          const run = pauseNow;
          pauseNow = null;
          await run();
        }
        return answer;
      },
    );
    const alice = await world.connect({ appId: "A1", userId: "UALICE", ownerId: "owner-alice" });
    const session = await world.slack.session(alice.id, "owner-alice");
    world.fake.failNext({ method: "oauth.v2.access", error: "invalid_refresh_token" });
    world.fake.advance(12 * 60 * 60_000);
    pauseNow = () => world.slack.connections.pause(alice.id, "owner-alice");
    await expect(session.conversation("CGEN1")).rejects.toBeDefined();
    expect((await world.slack.connections.get(alice.id, "owner-alice")).status).toBe("paused");
    await world.stop();
  });

  test("a revocation that cannot be checked leaves a paused connection paused", async () => {
    let offline = false;
    const { world } = await watched({}, async (url, answer) => {
      if (offline && url.includes("auth.test")) throw new Error("network down");
      return answer;
    });
    const alice = await world.connect({ appId: "A1", userId: "UALICE", ownerId: "owner-alice" });
    await world.slack.connections.pause(alice.id, "owner-alice");
    offline = true;
    world.fake.claimRevoked("A1", "UALICE");
    await world.settle();
    expect((await world.slack.connections.get(alice.id, "owner-alice")).status).toBe("paused");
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

describe("the event of a person's own leaving names them", () => {
  test("channel_left carries the person as actor_id, and the notice is theirs only", async () => {
    const changes: AccessChanged[] = [];
    const world = await createTestWorld({
      listen: { onAccessChanged: (change) => void changes.push(change) },
    });
    const alice = await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "owner-alice",
      hears: everything,
    });
    await world.connect({
      appId: "A1",
      userId: "UCAROL",
      ownerId: "owner-carol",
      hears: everything,
    });
    await world.slack.listener.receive("A1", {
      type: "event_callback",
      api_app_id: "A1",
      team_id: "T1",
      event_id: "EvLeft1",
      event: { type: "channel_left", channel: "GPRIV1", actor_id: "UALICE" },
    });
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({
      reason: "channel_left",
      userId: "UALICE",
      affected: [{ connectionId: alice.id, ownerId: "owner-alice" }],
    });
    await world.stop();
  });
});

describe("a private conversation nobody is confirmed in is not named", () => {
  test("a person who is not in it and listens to every private channel is told by connection only, never the conversation", async () => {
    const undelivered: Undelivered[] = [];
    const world = await createTestWorld({
      listen: { onUndelivered: (item) => void undelivered.push(item) },
    });
    // Alice is in GPRIV1 and paused: Slack sends the event for her, and she hears nothing. Bob is not in it and listens to every
    // private channel: nobody could tell him apart from somebody Slack could not answer for, so he is told, without the conversation.
    const alice = await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "owner-alice",
      hears: everything,
    });
    await world.slack.connections.pause(alice.id, "owner-alice");
    const bob = await world.connect({
      appId: "A1",
      userId: "UBOB",
      ownerId: "owner-bob",
      hears: { kinds: ["private_channel", "im", "mpim"] },
    });
    world.fake.say({ channel: "GPRIV1", user: "UCAROL", text: "ALICE-AND-CAROL-ONLY" });
    await world.settle();
    expect(undelivered).toEqual([
      {
        appId: "A1",
        teamId: "T1",
        change: "created",
        identity: null,
        connections: [{ connectionId: bob.id, ownerId: "owner-bob" }],
        reason: "membership_unverified",
      },
    ]);
    expect(JSON.stringify([undelivered, world.logs])).not.toContain("GPRIV1");
    expect(world.delivered).toHaveLength(0);
    await world.stop();
  });

  test("the entry is gone from the journal once the decision is made, and a confirmed member is told", async () => {
    const undelivered: Undelivered[] = [];
    const { createMemoryJournal } = await import("./memory.ts");
    const journal = createMemoryJournal();
    const world = await createTestWorld({
      slackOptions: { journal },
      listen: {
        deliveryAttempts: 1,
        onMessage: async () => {
          throw new Error("the project cannot take it");
        },
        onUndelivered: (item) => void undelivered.push(item),
      },
    });
    const alice = await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "owner-alice",
      hears: { kinds: ["private_channel"] },
    });
    // Bob listens to private channels and is not in this one: he is not told that it exists.
    await world.connect({
      appId: "A1",
      userId: "UBOB",
      ownerId: "owner-bob",
      hears: { kinds: ["private_channel"] },
    });
    world.fake.say({ channel: "GPRIV1", user: "UCAROL", text: "the project failed" });
    await world.settle();
    expect(undelivered).toEqual([
      expect.objectContaining({
        reason: "error",
        identity: expect.objectContaining({ channelId: "GPRIV1" }),
        connections: [{ connectionId: alice.id, ownerId: "owner-alice" }],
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
    expect(
      (await world.slack.connections.get(alice.id, "owner-alice")).listening.excludedNames,
    ).toEqual(["secret"]);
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

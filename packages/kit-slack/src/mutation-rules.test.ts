// What removing one guard at a time from the code showed was not protected by any test. Each test here fails when the guard it
// names is taken out: the list of who may see an event, the listening rules, the direct peers, the files, the people and the
// requests, what is sent and what is read. Nothing here asks for text, layout or the absence of a call for its own sake.
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { fetchAuthorizations, AUTHORIZATION_PAGES_MAX } from "./audience.ts";
import { membersOf } from "./conversations.ts";
import { isFileHost } from "./files.ts";
import { directPeersAllow, listenRefusal } from "./listening.ts";
import type { AccessChanged, Undelivered } from "./listener.ts";
import { createMemoryConnectionStore, createMemoryJournal } from "./memory.ts";
import { patchConnection, patchWaitMs } from "./patch.ts";
import { splitText } from "./send.ts";
import { verifySlackRequest } from "./signature.ts";
import { scopesFor } from "./scopes.ts";
import { createTestWorld, type FakeSlack } from "./testing.ts";
import type { Transport } from "./transport.ts";
import type { ConnectionStore, DeliveryJournal, SlackAppConfig, SlackConnection } from "./types.ts";

const tick = (ms = 0) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const everything = { kinds: ["public_channel", "private_channel", "im", "mpim"] } as const;

async function until(condition: () => boolean, ms = 3000) {
  const end = Date.now() + ms;
  while (!condition() && Date.now() < end) await tick(2);
}

const rejections: unknown[] = [];
const onRejection = (reason: unknown) => void rejections.push(reason);
beforeEach(() => {
  rejections.length = 0;
  process.on("unhandledRejection", onRejection);
});
afterEach(() => void process.off("unhandledRejection", onRejection));

type Rewrite = (url: string, answer: Response, init?: RequestInit) => Response | Promise<Response>;

/** A world whose calls to Slack can be watched and rewritten. */
async function watched(options: Parameters<typeof createTestWorld>[0] = {}, rewrite?: Rewrite) {
  let fake: FakeSlack | null = null;
  const urls: string[] = [];
  const world = await createTestWorld({
    ...options,
    onFake: (created) => void (fake = created),
    slackOptions: {
      ...options.slackOptions,
      fetch: async (url, init) => {
        urls.push(String(url));
        const answer = await (fake as FakeSlack).fetch(url, init);
        return rewrite ? rewrite(String(url), answer, init) : answer;
      },
    },
  });
  const calls = (method: string) => urls.filter((url) => url.includes(`/${method}`)).length;
  return { world, urls, calls };
}

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

/** The answer of Slack with one object changed. */
async function changed(
  answer: Response,
  change: (body: Record<string, any>) => void,
): Promise<Response> {
  const body = (await answer.json()) as Record<string, any>;
  change(body);
  return json(body);
}

const app: SlackAppConfig = {
  appId: "A1",
  teamId: "T1",
  clientId: "c",
  clientSecret: "s",
  appToken: "xapp-1",
};

const connectionOf = (listening: SlackConnection["listening"]): SlackConnection => ({
  id: "A1:T1:UALICE",
  appId: "A1",
  teamId: "T1",
  slackUserId: "UALICE",
  ownerId: "owner-alice",
  status: "active",
  scopes: scopesFor(["public_channels", "private_channels", "direct_messages"]),
  listening,
  createdAt: 1,
  version: 1,
});

describe("the list of who may see an event is read the safe way", () => {
  const listOf = (calls: { length: number }, page: (call: number) => Record<string, unknown>) =>
    ({
      call: async () => {
        calls.length += 1;
        return { ok: true, ...page(calls.length) };
      },
    }) as unknown as Transport;
  const alice = { team_id: "T1", user_id: "UALICE", is_bot: false };

  test("an event with no context is not asked about, whatever the list would say", async () => {
    for (const context of [null, ""]) {
      const calls: unknown[] = [];
      const transport = listOf(calls, () => ({ authorizations: [alice] }));
      expect(await fetchAuthorizations(transport, app, context)).toMatchObject({ complete: false });
      expect(calls).toHaveLength(0);
    }
  });

  test("an entry that is not an object, or a page that is not a list, is never a smaller list", async () => {
    for (const page of [
      { authorizations: [alice, null] },
      { authorizations: [alice, "UBOB"] },
      {},
    ]) {
      const transport = listOf([], () => page);
      expect(await fetchAuthorizations(transport, app, "ctx")).toMatchObject({ complete: false });
    }
  });

  test("a cursor that repeats ends the reading at once, and a list that never ends is cut at the page ceiling", async () => {
    const repeating: unknown[] = [];
    const same = listOf(repeating, () => ({
      authorizations: [alice],
      response_metadata: { next_cursor: "again" },
    }));
    expect(await fetchAuthorizations(same, app, "ctx")).toMatchObject({ complete: false });
    expect(repeating).toHaveLength(2);
    const endless: unknown[] = [];
    const forever = listOf(endless, (call) => ({
      authorizations: [alice],
      response_metadata: { next_cursor: `page-${call}` },
    }));
    expect(await fetchAuthorizations(forever, app, "ctx")).toMatchObject({ complete: false });
    expect(endless).toHaveLength(AUTHORIZATION_PAGES_MAX);
  });

  test("an app token that is empty when it is needed means nobody is named", async () => {
    let token = "xapp-1";
    const { world } = await watched(
      {
        slackOptions: {
          apps: [
            {
              appId: "A1",
              teamId: "T1",
              clientId: "cid1",
              clientSecret: "secret1",
              appToken: () => token,
            },
            {
              appId: "A2",
              teamId: "T2",
              clientId: "cid2",
              clientSecret: "secret2",
              appToken: "xapp-2",
            },
          ],
        },
      },
      async (url, answer) =>
        url.includes("apps.event.authorizations.list")
          ? json({
              ok: true,
              authorizations: [{ team_id: "T1", user_id: "UALICE", is_bot: false }],
            })
          : answer,
    );
    await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "owner-alice",
      hears: everything,
    });
    world.fake.say({ channel: "CGEN1", user: "UBOB", text: "named by a list" });
    await world.settle();
    expect(world.delivered).toHaveLength(1);
    token = "";
    world.fake.say({ channel: "CGEN1", user: "UBOB", text: "no token to ask with" });
    await world.settle();
    expect(world.delivered).toHaveLength(1);
    await world.stop();
  });
});

describe("a conversation is heard only as the person chose", () => {
  test("a person who hears no kind hears a conversation whose kind is not known yet no more than any other", () => {
    const quiet = connectionOf({ kinds: [] });
    expect(listenRefusal(quiet, { id: "C1", kind: null })).toBe("kind_not_heard");
    expect(listenRefusal(connectionOf({ kinds: ["im"] }), { id: "C1", kind: null })).toBeNull();
  });

  test("direct peers: nobody to name is not everybody named, and a person listed once is enough for none of the others", () => {
    const strict = connectionOf({ kinds: ["mpim"], directPeers: ["UBOB"] });
    expect(directPeersAllow(strict, [])).toBe(false);
    expect(directPeersAllow(strict, ["UBOB"])).toBe(true);
    expect(directPeersAllow(strict, ["UBOB", "UCAROL"])).toBe(false);
    expect(directPeersAllow(connectionOf({ kinds: ["mpim"] }), [])).toBe(true);
  });

  test("a list that is not certain to be whole is not a list: no members, a repeated cursor, too many pages", async () => {
    const answering = (answer: (page: number) => Record<string, unknown>) => {
      let page = 0;
      return { call: async () => answer(page++) } as unknown as Parameters<typeof membersOf>[0];
    };
    expect(
      await membersOf(
        answering(() => ({ ok: true })),
        "C1",
      ),
    ).toBeNull();
    expect(
      await membersOf(
        answering(() => ({ members: ["U1"], response_metadata: { next_cursor: "same" } })),
        "C1",
      ),
    ).toBeNull();
    expect(
      await membersOf(
        answering((page) => ({
          members: ["U1"],
          response_metadata: { next_cursor: `p${page}` },
        })),
        "C1",
      ),
    ).toBeNull();
    expect(
      await membersOf(
        answering((page) => ({
          members: [`U${page}`],
          response_metadata: { next_cursor: page < 2 ? `p${page}` : "" },
        })),
        "C1",
      ),
    ).toEqual(["U0", "U1", "U2"]);
  });

  test("a list of members longer than the limit is not a list", async () => {
    const caller = {
      call: async () => ({ members: ["U1", "U2", "U3", "U4", "U5"] }),
    } as unknown as Parameters<typeof membersOf>[0];
    expect(await membersOf(caller, "C1", 3)).toBeNull();
    expect(await membersOf(caller, "C1", 5)).toHaveLength(5);
  });
});

describe("what is sent is divided and checked before Slack is asked", () => {
  const wellFormed = (text: string) => text.isWellFormed();

  test("a text is divided at a paragraph first, then a line, then a space, and put together gives the text back", () => {
    expect(splitText("aa\n\nbbb\nccc", { max: 9 })).toEqual(["aa\n\n", "bbb\nccc"]);
    expect(splitText("aaaa bbbbbb", { max: 8 })).toEqual(["aaaa ", "bbbbbb"]);
    const text = "one two three\nfour five\n\nsix seven eight nine ten";
    expect(splitText(text, { max: 12 }).join("")).toBe(text);
  });

  test("a piece never ends inside a link or a mention, nor inside a character", () => {
    const text = `${"x".repeat(8)}<https://e.test/ab>${"y".repeat(5)}`;
    const pieces = splitText(text, { max: 24 });
    expect(pieces.join("")).toBe(text);
    for (const piece of pieces)
      expect((piece.match(/</g) ?? []).length).toBe((piece.match(/>/g) ?? []).length);
    const emoji = "😀".repeat(7);
    const parts = splitText(emoji, { max: 3 });
    expect(parts.join("")).toBe(emoji);
    for (const part of parts) {
      expect(wellFormed(part)).toBe(true);
      expect([...part].length).toBeLessThanOrEqual(3);
    }
  });

  test("an edit and a post are held to the same ceiling, counted in characters", async () => {
    const { world, calls } = await watched();
    const alice = await world.connect({ appId: "A1", userId: "UALICE", ownerId: "owner-alice" });
    const session = await world.slack.session(alice.id, "owner-alice");
    const sent = await session.send({ channel: "CGEN1", text: "short" });
    const before = calls("chat.");
    const fits = "😀".repeat(4000);
    const over = "😀".repeat(4001);
    await expect(session.send({ channel: "CGEN1", text: over })).rejects.toMatchObject({
      kind: "validation",
    });
    await expect(session.edit({ channel: "CGEN1", ts: sent.ts, text: over })).rejects.toMatchObject(
      { kind: "validation" },
    );
    expect(calls("chat.")).toBe(before);
    await expect(session.send({ channel: "CGEN1", text: fits })).resolves.toBeDefined();
    await expect(
      session.edit({ channel: "CGEN1", ts: sent.ts, text: fits }),
    ).resolves.toBeDefined();
    await world.stop();
  });

  test("an id that is a list, a timestamp that is not one, nine people and a broadcast with no thread never reach Slack", async () => {
    const { world, calls } = await watched();
    const alice = await world.connect({ appId: "A1", userId: "UALICE", ownerId: "owner-alice" });
    const session = await world.slack.session(alice.id, "owner-alice");
    const before = calls("");
    await expect(session.send({ channel: "CGEN1,CGEN2", text: "x" })).rejects.toThrow();
    await expect(
      session.send({ channel: "CGEN1", text: "x", threadTs: "not-a-timestamp" }),
    ).rejects.toThrow();
    await expect(session.send({ channel: "CGEN1", text: "x", broadcast: true })).rejects.toThrow();
    await expect(
      session.sendDirect({
        userIds: Array.from({ length: 9 }, (_, index) => `UPERSON${index}`),
        text: "x",
      }),
    ).rejects.toThrow();
    await expect(session.edit({ channel: "CGEN1", ts: "garbage", text: "x" })).rejects.toThrow();
    expect(calls("")).toBe(before);
    await world.stop();
  });

  test("an answer to a post that names no message is an unknown outcome, never a send", async () => {
    const { world } = await watched({}, async (url, answer) =>
      url.includes("chat.postMessage") ? json({ ok: true }) : answer,
    );
    const alice = await world.connect({ appId: "A1", userId: "UALICE", ownerId: "owner-alice" });
    const session = await world.slack.session(alice.id, "owner-alice");
    await expect(session.send({ channel: "CGEN1", text: "hello" })).rejects.toMatchObject({
      kind: "unknown_outcome",
    });
    await world.stop();
  });
});

describe("a request is only as old as the tolerance, in either direction", () => {
  test("a timestamp too far ahead is refused as one too far behind is", async () => {
    const { computeSlackSignature } = await import("./signature.ts");
    const now = 1_800_000_000_000;
    const body = "{}";
    const check = (offsetSeconds: number) => {
      const timestamp = String(now / 1000 + offsetSeconds);
      return verifySlackRequest(
        { body, timestamp, signature: computeSlackSignature({ body, timestamp }, "secret") },
        "secret",
        { now: () => now },
      );
    };
    expect(check(299)).toEqual({ valid: true });
    expect(check(-299)).toEqual({ valid: true });
    expect(check(301)).toEqual({ valid: false, reason: "stale_timestamp" });
    expect(check(-301)).toEqual({ valid: false, reason: "stale_timestamp" });
  });
});

describe("two writers that collide wait longer each time, within a short ceiling", () => {
  test("the wait grows with the attempt and never passes fifty milliseconds", () => {
    const almostOne = () => 0.999;
    const waits = [0, 1, 2, 3, 4, 5, 6, 10].map((attempt) => patchWaitMs(attempt, almostOne));
    expect(waits[0]).toBeLessThan(waits[3] ?? 0);
    expect(waits[3]).toBeLessThan(waits[5] ?? 0);
    for (const wait of waits) expect(wait).toBeLessThanOrEqual(50);
    expect(patchWaitMs(2, () => 0)).toBe(0);
  });
});

async function aliceWorld(options: Parameters<typeof createTestWorld>[0] = {}) {
  const world = await createTestWorld({
    ...options,
    listen: { maintainEveryMs: 0, ...options.listen },
  });
  const alice = await world.connect({
    appId: "A1",
    userId: "UALICE",
    ownerId: "owner-alice",
    hears: everything,
  });
  return { world, alice };
}

const eventOf = (team: string, inner: Record<string, unknown>, id: string) => ({
  type: "event_callback",
  api_app_id: "A1",
  team_id: team,
  event_id: id,
  event: inner,
});

describe("an event that is not about this workspace or this person tells nobody", () => {
  async function listening() {
    const changes: AccessChanged[] = [];
    const lost: string[] = [];
    const store = createMemoryConnectionStore();
    const world = await createTestWorld({
      slackOptions: { store },
      listen: {
        onAccessChanged: (change) => void changes.push(change),
        onConnectionLost: (connection) => void lost.push(connection.id),
      },
    });
    const alice = await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "owner-alice",
      hears: everything,
    });
    return { world, changes, lost, alice, store };
  }

  test("the same user id in another workspace loses nothing and tells nothing", async () => {
    const { world, changes, lost, alice, store } = await listening();
    world.fake.revokeTokensSilently("A1", "UALICE");
    const left = { type: "member_left_channel", user: "UALICE", channel: "CGEN2" };
    await world.slack.listener.receive("A1", eventOf("T2", left, "EvOther1"));
    await world.slack.listener.receive(
      "A1",
      eventOf("T2", { type: "tokens_revoked", tokens: { oauth: ["UALICE"] } }, "EvOther2"),
    );
    expect(changes).toEqual([]);
    expect(lost).toEqual([]);
    expect(await store.get(alice.id)).not.toBeNull();
    // The same events of her own workspace are applied.
    await world.slack.listener.receive(
      "A1",
      eventOf("T1", { ...left, channel: "CGEN1" }, "EvOwn1"),
    );
    expect(changes).toHaveLength(1);
    await world.slack.listener.receive(
      "A1",
      eventOf("T1", { type: "tokens_revoked", tokens: { oauth: ["UALICE"] } }, "EvOwn2"),
    );
    expect(lost).toEqual([alice.id]);
    await world.stop();
  });

  test("somebody who left and is not connected tells nobody, and an event that names nobody says so", async () => {
    const { world, changes, alice } = await listening();
    await world.slack.listener.receive(
      "A1",
      eventOf("T1", { type: "member_left_channel", user: "UBOB", channel: "CGEN1" }, "EvBob"),
    );
    expect(changes).toEqual([]);
    await world.slack.listener.receive(
      "A1",
      eventOf("T1", { type: "channel_archive", channel: "GPRIV1" }, "EvArchive"),
    );
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({ reason: "archived", userId: null, affected: null });
    await world.slack.listener.receive(
      "A1",
      eventOf("T1", { type: "member_left_channel", user: "UALICE", channel: "GPRIV1" }, "EvAlice"),
    );
    expect(changes[1]?.affected).toEqual([{ connectionId: alice.id, ownerId: "owner-alice" }]);
    await world.stop();
  });
});

describe("a group conversation needs a list of its members, as a private channel does", () => {
  test("an answer with no list delivers nothing and reads nothing", async () => {
    let strip = false;
    const { world } = await watched({}, async (url, answer) =>
      strip && url.includes("conversations.members")
        ? changed(answer, (body) => void delete body.members)
        : answer,
    );
    const alice = await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "owner-alice",
      hears: { kinds: ["mpim"] },
    });
    world.fake.say({ channel: "MPAC1", user: "UBOB", text: "answered with the field" });
    await world.settle();
    expect(world.delivered).toHaveLength(1);
    const session = await world.slack.session(alice.id, "owner-alice");
    await expect(session.read("MPAC1")).resolves.toMatchObject({ complete: true });
    strip = true;
    world.fake.say({ channel: "MPAC1", user: "UBOB", text: "answered without it" });
    await world.settle();
    expect(world.delivered).toHaveLength(1);
    await expect(session.read("MPAC1")).rejects.toMatchObject({ kind: "forbidden" });
    await world.stop();
  });
});

describe("an excluded public channel stays excluded under another id or another name", () => {
  test("by its name when its id changed without the event", async () => {
    const world = await createTestWorld();
    const alice = await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "owner-alice",
      hears: { kinds: ["public_channel"], excludeChannels: ["CGEN1"] },
    });
    world.fake.addConversation({
      id: "CTEAM1",
      teamId: "T1",
      kind: "public_channel",
      name: "team",
      members: ["UALICE", "UBOB"],
    });
    world.fake.dropNextEvent();
    world.fake.changeChannelId("CGEN1", "CNEW1");
    await world.settle();
    world.fake.say({ channel: "CNEW1", user: "UBOB", text: "under the new id" });
    await world.settle();
    expect(world.delivered).toEqual([]);
    const session = await world.slack.session(alice.id, "owner-alice");
    await expect(session.read("CNEW1")).rejects.toMatchObject({ kind: "forbidden" });
    world.fake.say({ channel: "CTEAM1", user: "UBOB", text: "another channel" });
    await world.settle();
    expect(world.delivered.map((item) => item.message?.text)).toEqual(["another channel"]);
    await world.stop();
  });

  test("by an earlier name when the channel was renamed and its id changed", async () => {
    let renamed = false;
    const { world } = await watched({}, async (url, answer) =>
      renamed && url.includes("conversations.info")
        ? changed(answer, (body) => {
            body.channel.name = "renamed";
            body.channel.previous_names = ["general"];
          })
        : answer,
    );
    const alice = await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "owner-alice",
      hears: { kinds: ["public_channel"], excludeChannels: ["CGEN1"] },
    });
    renamed = true;
    world.fake.dropNextEvent();
    world.fake.changeChannelId("CGEN1", "CNEW1");
    await world.settle();
    world.fake.say({ channel: "CNEW1", user: "UBOB", text: "under the new name and id" });
    await world.settle();
    expect(world.delivered).toEqual([]);
    const session = await world.slack.session(alice.id, "owner-alice");
    await expect(session.read("CNEW1")).rejects.toMatchObject({ kind: "forbidden" });
    await world.stop();
  });
});

describe("a group conversation with chosen peers", () => {
  test("is heard when every other member is listed, and not when the people cannot be read, nor from a stale list", async () => {
    let membersDown = false;
    const undelivered: Undelivered[] = [];
    const { world } = await watched(
      { listen: { onUndelivered: (item) => void undelivered.push(item) } },
      async (url, answer) =>
        membersDown && url.includes("conversations.members")
          ? json({ ok: false, error: "fatal_error" })
          : answer,
    );
    // Alice listed both the others of the group: she is not one of the "others".
    await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "owner-alice",
      hears: { kinds: ["mpim"], directPeers: ["UBOB", "UCAROL"] },
    });
    world.fake.say({ channel: "MPAC1", user: "UBOB", text: "everybody listed" });
    await world.settle();
    expect(world.delivered).toHaveLength(1);
    // Bob listens with no peers chosen: when the people cannot be read, nothing is delivered, and the failure is not remembered.
    await world.connect({
      appId: "A1",
      userId: "UBOB",
      ownerId: "owner-bob",
      hears: { kinds: ["mpim"] },
    });
    world.delivered.length = 0;
    world.fake.addConversation({
      id: "MPBC1",
      teamId: "T1",
      kind: "mpim",
      members: ["UBOB", "UCAROL"],
    });
    membersDown = true;
    world.fake.say({ channel: "MPBC1", user: "UCAROL", text: "people unreadable" });
    await world.settle();
    expect(world.delivered).toEqual([]);
    expect(undelivered.map((item) => item.reason)).toEqual(["membership_unverified"]);
    membersDown = false;
    world.fake.say({ channel: "MPBC1", user: "UCAROL", text: "people readable again" });
    await world.settle();
    expect(world.delivered.map((item) => item.message?.text)).toEqual(["people readable again"]);
    await world.stop();
  });

  test("leaving and coming back asks again who the others are", async () => {
    const world = await createTestWorld();
    await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "owner-alice",
      hears: { kinds: ["mpim"], directPeers: ["UBOB"] },
    });
    world.fake.addConversation({
      id: "MPAB1",
      teamId: "T1",
      kind: "mpim",
      members: ["UALICE", "UBOB"],
    });
    world.fake.say({ channel: "MPAB1", user: "UBOB", text: "only bob" });
    await world.settle();
    expect(world.delivered).toHaveLength(1);
    // Carol is added without an event, and Alice leaves and comes back: the list of the others is not the one remembered.
    world.fake.join("MPAB1", "UCAROL");
    world.fake.leaveWithEvent("MPAB1", "UALICE");
    await world.settle();
    world.fake.join("MPAB1", "UALICE");
    world.fake.say({ channel: "MPAB1", user: "UBOB", text: "now with carol" });
    await world.settle();
    expect(world.delivered).toHaveLength(1);
    await world.stop();
  });
});

describe("a retry whose store cannot say who still listens delivers to nobody", () => {
  test("the attempt after a failure is not made", async () => {
    const inner = createMemoryConnectionStore();
    let down = false;
    const store: ConnectionStore = {
      ...inner,
      get: async (id) => {
        if (down) throw new Error("the store is down");
        return inner.get(id);
      },
    };
    const attempts: number[] = [];
    const { world } = await aliceWorld({
      slackOptions: { store },
      listen: {
        deliveryAttempts: 3,
        onMessage: async (_, { attempt }) => {
          attempts.push(attempt);
          down = true;
          throw new Error("the handler fails");
        },
      },
    });
    world.fake.say({ channel: "CGEN1", user: "UCAROL", text: "retry with the store down" });
    await world.settle();
    await tick(150);
    down = false;
    expect(attempts).toEqual([1]);
    await world.stop();
  });
});

describe("a private conversation the list does not name", () => {
  test("is not told to the project, not even for a member, while a public one is", async () => {
    const undelivered: Undelivered[] = [];
    const { world } = await watched(
      { listen: { onUndelivered: (item) => void undelivered.push(item) } },
      async (url, answer) =>
        url.includes("apps.event.authorizations.list")
          ? json({
              ok: true,
              authorizations: [{ team_id: "T1", user_id: "UCAROL", is_bot: false }],
            })
          : answer,
    );
    await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "owner-alice",
      hears: everything,
    });
    world.fake.say({ channel: "GPRIV1", user: "UCAROL", text: "private" });
    await world.settle();
    expect(undelivered).toEqual([]);
    world.fake.say({ channel: "CGEN1", user: "UCAROL", text: "public" });
    await world.settle();
    expect(undelivered.map((item) => [item.reason, item.identity?.channelId])).toEqual([
      ["no_authorization_matches", "CGEN1"],
    ]);
    await world.stop();
  });
});

describe("the lease of what a process handles", () => {
  test("is renewed by the process itself, whatever else the journal does", async () => {
    const inner = createMemoryJournal();
    // A journal that never hands a process its own entries back: only the renewal keeps the lease.
    const journal: DeliveryJournal = { ...inner, claimExpired: async () => [] };
    const { world } = await aliceWorld({
      slackOptions: { journal },
      listen: {
        journalLeaseMs: 30_000,
        onMessage: () => new Promise<void>(() => undefined),
        handlerTimeoutMs: 60_000,
      },
    });
    world.fake.say({ channel: "CGEN1", user: "UCAROL", text: "in hand" });
    await until(() => inner.entries().length === 1);
    for (let round = 0; round < 3; round++) {
      world.fake.advance(29_000);
      await world.slack.listener.maintain();
    }
    const now = world.fake.now();
    expect(await inner.claimExpired("another", now, now + 30_000, 100)).toEqual([]);
    await world.listening.stop({ timeoutMs: 20 });
  });

  test("a renewal that never answers does not stop the next one", async () => {
    const inner = createMemoryJournal();
    let renewals = 0;
    const journal: DeliveryJournal = {
      ...inner,
      renew: (instance, ids, until) => {
        renewals += 1;
        return renewals === 1
          ? new Promise<void>(() => undefined)
          : inner.renew(instance, ids, until);
      },
    };
    const { world } = await aliceWorld({
      slackOptions: { journal },
      listen: {
        journalTimeoutMs: 30,
        onMessage: () => new Promise<void>(() => undefined),
        handlerTimeoutMs: 60_000,
      },
    });
    world.fake.say({ channel: "CGEN1", user: "UCAROL", text: "in hand" });
    await until(() => inner.entries().length === 1);
    const first = await Promise.race([
      world.slack.listener.maintain().then(() => "returned"),
      tick(1500).then(() => "stuck"),
    ]);
    expect(first).toBe("returned");
    await world.slack.listener.maintain();
    expect(renewals).toBeGreaterThanOrEqual(2);
    await world.listening.stop({ timeoutMs: 20 });
  });
});

describe("the recheck says unknown when it could not find out", () => {
  test("a failing question, and people of a direct conversation that cannot be read", async () => {
    let infoDown = false;
    let membersDown = false;
    const { world } = await watched({}, async (url, answer) => {
      if (infoDown && url.includes("conversations.info"))
        return new Response("oops", { status: 500 });
      if (membersDown && url.includes("conversations.members"))
        return json({ ok: false, error: "fatal_error" });
      return answer;
    });
    const alice = await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "owner-alice",
      hears: { kinds: ["mpim"], directPeers: ["UBOB", "UCAROL"] },
    });
    const ask = () => world.slack.recheckAudience({ appId: "A1", channelId: "MPAC1" });
    expect(await ask()).toEqual({ canSee: [alice.id], cannotSee: [], unknown: [] });
    membersDown = true;
    expect(await ask()).toEqual({ canSee: [], cannotSee: [], unknown: [alice.id] });
    membersDown = false;
    infoDown = true;
    expect(await ask()).toEqual({ canSee: [], cannotSee: [], unknown: [alice.id] });
    await world.stop();
  });
});

describe("a file is fetched only from what Slack answered, and only when it is the person's to read", () => {
  /** Carol uploads to the private channel, and the answers about the file can be rewritten after that. */
  async function carolsFile(
    after: (
      url: string,
      answer: Response,
      init?: RequestInit,
    ) => Response | Promise<Response> | null = () => null,
    change: {
      files: ((body: Record<string, any>) => void) | null;
      upload: ((body: Record<string, any>) => void) | null;
    } = { files: null, upload: null },
  ) {
    const watch = await watched({}, async (url, answer, init) => {
      if (url.includes("files.info") && change.files) return changed(answer, change.files);
      if (url.includes("files.getUploadURLExternal") && change.upload)
        return changed(answer, change.upload);
      return (await after(url, answer, init)) ?? answer;
    });
    const carol = await watch.world.connect({
      appId: "A1",
      userId: "UCAROL",
      ownerId: "owner-carol",
      hears: { kinds: ["private_channel"] },
    });
    const session = await watch.world.slack.session(carol.id, "owner-carol");
    const { fileId } = await session.upload({
      filename: "secret.txt",
      bytes: new TextEncoder().encode("TOP-SECRET-BYTES"),
      channel: "GPRIV1",
    });
    const fileCalls = () => watch.urls.filter((url) => !url.includes("/api/")).length;
    return { ...watch, carol, session, fileId, fileCalls, change };
  }

  test("an address with only a user name, only a password or a host that merely ends like Slack's gets no token and no call", async () => {
    for (const address of [
      "https://user@files.slack.com/files-pri/x",
      "https://:secret@files.slack.com/files-pri/x",
      "https://files.evilslack.com/files-pri/x",
      "https://evilslack.com/files-pri/x",
    ]) {
      const { world, session, fileId, fileCalls, change } = await carolsFile();
      change.files = (body) => {
        body.file.url_private = address;
        body.file.url_private_download = address;
      };
      const before = fileCalls();
      await expect(session.download(fileId)).rejects.toMatchObject({ kind: "unsupported" });
      expect(fileCalls()).toBe(before);
      await world.stop();
    }
    expect(isFileHost("files.slack.com", ["*.slack.com"])).toBe(true);
    expect(isFileHost("evilslack.com", ["*.slack.com"])).toBe(false);
  });

  test("Slack answering another file, or one shared nowhere, hands nothing over", async () => {
    const { world, session, fileId, fileCalls, change } = await carolsFile();
    const before = fileCalls();
    change.files = (body) => void (body.file.id = "FOTHER01");
    await expect(session.download(fileId)).rejects.toMatchObject({ kind: "not_found" });
    change.files = (body) => {
      for (const key of ["channels", "groups", "ims", "shares"]) delete body.file[key];
    };
    await expect(session.download(fileId)).rejects.toMatchObject({ kind: "forbidden" });
    expect(fileCalls()).toBe(before);
    await world.stop();
  });

  test("where Slack lists the shares, in shares.public or shares.private, is read, and no more than ten are judged", async () => {
    const { world, session, fileId, change, calls } = await carolsFile();
    const only = (shares: Record<string, unknown>) => (body: Record<string, any>) => {
      for (const key of ["channels", "groups", "ims"]) delete body.file[key];
      body.file.shares = shares;
    };
    change.files = only({ private: { GPRIV1: [{ ts: "1.000001" }] } });
    expect(new TextDecoder().decode((await session.download(fileId)).bytes)).toBe(
      "TOP-SECRET-BYTES",
    );
    change.files = only({ public: { GPRIV1: [{ ts: "1.000001" }] } });
    expect(new TextDecoder().decode((await session.download(fileId)).bytes)).toBe(
      "TOP-SECRET-BYTES",
    );
    const many = Object.fromEntries(
      Array.from({ length: 15 }, (_, index) => [`CELSE${String(index).padStart(2, "0")}`, [{}]]),
    );
    change.files = only({ public: many });
    const before = calls("conversations.info");
    await expect(session.download(fileId)).rejects.toMatchObject({ kind: "forbidden" });
    expect(calls("conversations.info") - before).toBeLessThanOrEqual(10);
    await world.stop();
  });

  test("a redirect is followed by the kit, and the token goes to the first host only", async () => {
    const seen: { url: string; authorization: string | undefined }[] = [];
    let armed = false;
    const reply = (url: string, init?: RequestInit): Response | null => {
      if (!armed || url.includes("/api/")) return null;
      const authorization = (init?.headers as Record<string, string> | undefined)?.authorization;
      seen.push({ url, authorization });
      if (url.startsWith("https://files.slack.com/")) {
        const redirect = new Response(null, {
          status: 302,
          headers: { location: "https://files.slack-edge.com/elsewhere" },
        });
        // A client that follows by itself would do it with the same headers.
        return init?.redirect === "manual"
          ? redirect
          : reply("https://files.slack-edge.com/elsewhere", init);
      }
      return new Response(new Uint8Array([7, 8]), {
        status: 200,
        headers: { "content-type": "application/octet-stream" },
      });
    };
    const { world, session, fileId } = await carolsFile((url, _, init) => reply(url, init));
    armed = true;
    expect([...(await session.download(fileId)).bytes]).toEqual([7, 8]);
    expect(seen.filter((item) => item.url.startsWith("https://files.slack.com/"))).toHaveLength(1);
    expect(seen[0]?.authorization).toMatch(/^Bearer /);
    const elsewhere = seen.filter((item) => item.url.startsWith("https://files.slack-edge.com/"));
    expect(elsewhere).not.toHaveLength(0);
    for (const item of elsewhere) expect(item.authorization).toBeUndefined();
    await world.stop();
  });

  test("an upload address that is not https on a Slack host is not sent the bytes", async () => {
    const { world, session, fileCalls, change } = await carolsFile();
    change.upload = (body) => void (body.upload_url = "http://files.slack.com/upload/x");
    const before = fileCalls();
    await expect(
      session.upload({ filename: "a.txt", bytes: new Uint8Array([1]), channel: "GPRIV1" }),
    ).rejects.toMatchObject({ kind: "unavailable" });
    expect(fileCalls()).toBe(before);
    await world.stop();
  });

  test("a file of a direct conversation is not fetched when its other people are not the chosen ones, nor when they cannot be read", async () => {
    let membersDown = false;
    const { world, urls } = await watched({}, async (url, answer) =>
      membersDown && url.includes("conversations.members")
        ? json({ ok: false, error: "fatal_error" })
        : answer,
    );
    const alice = await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "owner-alice",
      hears: { kinds: ["im"] },
    });
    const session = await world.slack.session(alice.id, "owner-alice");
    const { fileId } = await session.upload({
      filename: "direct.txt",
      bytes: new Uint8Array([1, 2, 3]),
      channel: "DAC1",
    });
    const fileCalls = () => urls.filter((url) => !url.includes("/api/")).length;
    const group = await session.upload({
      filename: "group.txt",
      bytes: new Uint8Array([4]),
      channel: "MPAC1",
    });
    expect([...(await session.download(fileId)).bytes]).toEqual([1, 2, 3]);
    const before = fileCalls();
    await world.slack.connections.setListening(alice.id, "owner-alice", {
      kinds: ["im"],
      directPeers: ["UBOB"],
    });
    await expect(session.download(fileId)).rejects.toMatchObject({ kind: "forbidden" });
    await world.slack.connections.setListening(alice.id, "owner-alice", {
      kinds: ["mpim"],
      directPeers: ["UBOB", "UCAROL"],
    });
    membersDown = true;
    await expect(session.download(group.fileId)).rejects.toMatchObject({ kind: "forbidden" });
    membersDown = false;
    expect(fileCalls()).toBe(before);
    expect([...(await session.download(group.fileId)).bytes]).toEqual([4]);
    await world.stop();
  });

  test("a failure of Slack while judging a file is shown as it is, never as a refusal", async () => {
    let infoDown = false;
    const { world, session, fileId } = await carolsFile((url) =>
      infoDown && url.includes("conversations.info") ? new Response("oops", { status: 500 }) : null,
    );
    infoDown = true;
    await expect(session.download(fileId)).rejects.toMatchObject({ kind: "unavailable" });
    await world.stop();
  });

  test("a channel excluded while it is judged is not named in a text", async () => {
    let exclude: (() => Promise<unknown>) | null = null;
    const { world } = await watched({}, async (url, answer) => {
      if (url.includes("conversations.info") && exclude) {
        const run = exclude;
        exclude = null;
        await run();
      }
      return answer;
    });
    const carol = await world.connect({
      appId: "A1",
      userId: "UCAROL",
      ownerId: "owner-carol",
      hears: { kinds: ["public_channel"] },
    });
    const session = await world.slack.session(carol.id, "owner-carol");
    expect((await session.resolveText("see <#CGEN1>")).text).toBe("see #general");
    exclude = () =>
      world.slack.connections.setListening(carol.id, "owner-carol", {
        kinds: ["public_channel"],
        excludeChannels: ["CGEN1"],
      });
    expect((await session.resolveText("see <#CGEN1>")).text).toBe("see #CGEN1");
    await world.stop();
  });
});

describe("who connects, and who a connection belongs to", () => {
  test("an authorization started for one app is not completed for another, and an organization-wide install is refused", async () => {
    let enterprise = false;
    const { world } = await watched({}, async (url, answer) =>
      enterprise && url.includes("oauth.v2.access")
        ? changed(answer, (body) => void (body.is_enterprise_install = true))
        : answer,
    );
    const { state } = await world.slack.oauth.authorizeUrl({
      appId: "A1",
      ownerId: "owner-bob",
      capabilities: ["public_channels"],
      redirectUri: "https://example.test/cb",
    });
    const approved = world.fake.approve({
      appId: "A2",
      userId: "UBOB",
      scopes: scopesFor(["public_channels"]),
    });
    if ("error" in approved) throw new Error(approved.error);
    await expect(
      world.slack.oauth.complete({
        appId: "A2",
        code: approved.code,
        state,
        ownerId: "owner-bob",
        redirectUri: "https://example.test/cb",
      }),
    ).rejects.toMatchObject({ kind: "auth" });
    enterprise = true;
    await expect(
      world.connect({ appId: "A1", userId: "UBOB", ownerId: "owner-bob" }),
    ).rejects.toMatchObject({ kind: "unsupported" });
    expect(await world.slack.connections.listByOwner("owner-bob")).toEqual([]);
    await world.stop();
  });

  test("a connection with a blank owner is not reached through the owner's own sessions either", async () => {
    const store = createMemoryConnectionStore();
    await store.put(
      {
        ...connectionOf({ kinds: ["public_channel"] }),
        id: "A1:T1:ULEGACY",
        slackUserId: "ULEGACY",
        ownerId: " ",
      },
      null,
    );
    const world = await createTestWorld({ slackOptions: { store } });
    await expect(world.slack.sessionFor(" ")).rejects.toMatchObject({ kind: "not_found" });
    await expect(world.slack.connections.listByOwner(" ")).rejects.toMatchObject({
      kind: "not_found",
    });
    await world.stop();
  });

  test("a connection that changed hands between the check and the change is not changed", async () => {
    const inner = createMemoryConnectionStore();
    let reads = 0;
    let swapAfter = Number.POSITIVE_INFINITY;
    const puts: SlackConnection[] = [];
    const store: ConnectionStore = {
      ...inner,
      get: async (id) => {
        const found = await inner.get(id);
        reads += 1;
        return found && reads > swapAfter ? { ...found, ownerId: "somebody-else" } : found;
      },
      put: async (connection, expected) => {
        puts.push(connection);
        return inner.put(connection, expected);
      },
    };
    const world = await createTestWorld({ slackOptions: { store } });
    const alice = await world.connect({ appId: "A1", userId: "UALICE", ownerId: "owner-alice" });
    reads = 0;
    swapAfter = 1;
    puts.length = 0;
    await expect(world.slack.connections.pause(alice.id, "owner-alice")).rejects.toMatchObject({
      kind: "not_found",
    });
    expect(puts).toEqual([]);
    await world.stop();
  });
});

describe("the tokens of a connection", () => {
  test("a connection that needs the person again is not called with, by a session that was made before", async () => {
    const store = createMemoryConnectionStore();
    const { world, calls } = await watched({ slackOptions: { store } });
    const alice = await world.connect({ appId: "A1", userId: "UALICE", ownerId: "owner-alice" });
    const session = await world.slack.session(alice.id, "owner-alice");
    await patchConnection(store, alice.id, (current) => ({ ...current, status: "needs_reauth" }));
    const before = calls("");
    await expect(session.send({ channel: "CGEN1", text: "x" })).rejects.toMatchObject({
      kind: "auth",
    });
    expect(calls("")).toBe(before);
    await expect(world.slack.session(alice.id, "owner-alice")).rejects.toMatchObject({
      kind: "auth",
    });
    await world.stop();
  });

  test("a refresh answered with a bot token puts it nowhere", async () => {
    const store = createMemoryConnectionStore();
    let refreshing = false;
    const { world } = await watched(
      { rotation: true, slackOptions: { store } },
      async (url, answer) =>
        refreshing && url.includes("oauth.v2.access")
          ? json({
              ok: true,
              token_type: "bot",
              access_token: "xoxb-a-bot",
              refresh_token: "xoxe-bot",
              expires_in: 3600,
            })
          : answer,
    );
    const alice = await world.connect({ appId: "A1", userId: "UALICE", ownerId: "owner-alice" });
    const session = await world.slack.session(alice.id, "owner-alice");
    refreshing = true;
    world.fake.advance(12 * 60 * 60_000);
    await expect(session.conversation("CGEN1")).rejects.toMatchObject({ kind: "auth" });
    expect((await store.loadCredentials(alice.id))?.userToken).not.toBe("xoxb-a-bot");
    await world.stop();
  });
});

describe("what was sent is found by what Slack dated after it, and never said not to have been sent", () => {
  test("another person's identical words, a limited history and a page ceiling are never a send", async () => {
    let limited = false;
    const { world, calls } = await watched({ historyPageMax: 2 }, async (url, answer) =>
      limited && url.includes("conversations.history")
        ? changed(answer, (body) => void (body.is_limited = true))
        : answer,
    );
    const alice = await world.connect({ appId: "A1", userId: "UALICE", ownerId: "owner-alice" });
    const session = await world.slack.session(alice.id, "owner-alice");
    const base = await session.latestTs({ channel: "CGEN1" });
    world.fake.say({ channel: "CGEN1", user: "UBOB", text: "same words" });
    expect(
      await session.findOwnMessage({ channel: "CGEN1", text: "same words", afterTs: base }),
    ).toEqual({ status: "unknown", reason: "not_seen" });
    limited = true;
    expect(
      await session.findOwnMessage({ channel: "CGEN1", text: "same words", afterTs: base }),
    ).toEqual({ status: "unknown", reason: "cut" });
    limited = false;
    for (let index = 0; index < 5; index++)
      world.fake.say({ channel: "CGEN1", user: "UBOB", text: `other ${index}` });
    expect(
      await session.findOwnMessage({
        channel: "CGEN1",
        text: "same words",
        afterTs: base,
        maxPages: 1,
      }),
    ).toEqual({ status: "unknown", reason: "cut" });
    // Only what is after the base is asked for: a long history before it costs one question.
    const newest = await session.latestTs({ channel: "CGEN1" });
    const before = calls("conversations.history");
    await session.findOwnMessage({ channel: "CGEN1", text: "same words", afterTs: newest });
    expect(calls("conversations.history") - before).toBe(1);
    await world.stop();
  });

  test("the newest message of a thread is the newest by Slack's clock, whatever the order of the pages", async () => {
    let reversed = false;
    const { world } = await watched({ historyPageMax: 2 }, async (url, answer) =>
      reversed && url.includes("conversations.replies")
        ? changed(answer, (body) => void body.messages.reverse())
        : answer,
    );
    const alice = await world.connect({ appId: "A1", userId: "UALICE", ownerId: "owner-alice" });
    const session = await world.slack.session(alice.id, "owner-alice");
    const root = world.fake.say({ channel: "CGEN1", user: "UBOB", text: "root" });
    let last = root;
    for (let index = 0; index < 5; index++)
      last = world.fake.say({
        channel: "CGEN1",
        user: "UBOB",
        text: `reply ${index}`,
        threadTs: root,
      });
    expect(await session.latestTs({ channel: "CGEN1", threadTs: root })).toBe(last);
    reversed = true;
    expect(await session.latestTs({ channel: "CGEN1", threadTs: root })).toBe(last);
    await world.stop();
  });
});

describe("a read has a ceiling of calls", () => {
  test("a ceiling lower than the pages stops the read, says so, and asks no more", async () => {
    const { world, calls } = await watched({ historyPageMax: 1 });
    const alice = await world.connect({ appId: "A1", userId: "UALICE", ownerId: "owner-alice" });
    for (let index = 0; index < 6; index++)
      world.fake.backdate({ channel: "CGEN1", user: "UBOB", text: `old ${index}` });
    const session = await world.slack.session(alice.id, "owner-alice");
    const before = calls("conversations.history");
    const result = await session.read("CGEN1", { maxCalls: 2, maxPages: 20 });
    expect(calls("conversations.history") - before).toBe(2);
    expect(result.complete).toBe(false);
    expect(result.cuts.map((cut) => cut.reason)).toContain("call_cap");
    await world.stop();
  });
});

describe("an envelope is acknowledged only when the project's side has it in hand", () => {
  test("an acceptance that throws, one that says no and one that says yes", async () => {
    const { createSocketRunner } = await import("./socket.ts");
    const { createTransport } = await import("./transport.ts");
    // A person is connected so that Slack has somebody to send the event to; the only socket is the runner below.
    const world = await createTestWorld({ listen: { socket: false } });
    await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "owner-alice",
      hears: everything,
    });
    const fake = world.fake;
    const transport = createTransport({
      fetch: fake.fetch,
      now: fake.now,
      sleep: async (ms) => fake.advance(ms),
    });
    let mode: "throws" | "no" | "yes" = "throws";
    const runner = createSocketRunner({
      app,
      transport,
      random: () => 0,
      accept: async () => {
        if (mode === "throws") throw new Error("the project is down");
        return mode === "yes";
      },
      createSocket: (url) => fake.createSocket(url),
      watchdogIntervalMs: 5,
      helloTimeoutMs: 2000,
    });
    await runner.start();
    fake.say({ channel: "CGEN1", user: "UBOB", text: "one" });
    await tick(30);
    mode = "no";
    fake.say({ channel: "CGEN1", user: "UBOB", text: "two" });
    await tick(30);
    expect(fake.acked()).toEqual([]);
    mode = "yes";
    fake.say({ channel: "CGEN1", user: "UBOB", text: "three" });
    await until(() => fake.acked().length === 1);
    expect(fake.acked()).toHaveLength(1);
    await runner.stop();
    await world.stop();
  });
});

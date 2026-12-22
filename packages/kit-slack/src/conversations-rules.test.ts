// Listing what a person's own token sees, so the person can choose what to hear; a direct message as Slack words it; the id of a person.
import { describe, expect, test } from "bun:test";
import { isSlackError } from "./errors.ts";
import { createMemoryConnectionStore } from "./memory.ts";
import { createTestWorld, type FakeSlack, type TestWorld } from "./testing.ts";

const hearsNothing = { kinds: [] } as const;

async function alice(world: TestWorld, options?: Parameters<TestWorld["connect"]>[0]["hears"]) {
  const connection = await world.connect({
    appId: "A1",
    userId: "UALICE",
    ownerId: "owner-alice",
    ...(options ? { hears: options } : {}),
  });
  return world.slack.session(connection.id, "owner-alice");
}

const idsOf = (page: { items: { id: string }[] }) => page.items.map((item) => item.id).sort();
const listCalls = (world: TestWorld) =>
  world.fake.calls().filter((call) => call.method === "conversations.list");

describe("listing conversations", () => {
  test("it works before any listening exists and is not limited by it", async () => {
    const world = await createTestWorld();
    const session = await alice(world, hearsNothing);
    expect((await session.conversations()).items.length).toBe(5);
    await world.slack.connections.setListening(session.connection.id, "owner-alice", {
      kinds: ["public_channel"],
      channels: ["CGEN1"],
    });
    expect(idsOf(await session.conversations())).toEqual([
      "CGEN1",
      "DAB1",
      "DAC1",
      "GPRIV1",
      "MPAC1",
    ]);
    await world.stop();
  });

  test("a person never sees a conversation their own token cannot see", async () => {
    const world = await createTestWorld();
    const bob = await world.connect({ appId: "A1", userId: "UBOB", ownerId: "owner-bob" });
    const session = await world.slack.session(bob.id, "owner-bob");
    // Bob is not in GPRIV1 nor in the direct message of alice and carol; he sees his own.
    expect(idsOf(await session.conversations())).toEqual(["CGEN1", "DAB1", "MPAC1"]);
    // The same list through another workspace's connection never names a conversation of T1.
    const other = await world.connect({ appId: "A2", userId: "UBOB", ownerId: "owner-bob" });
    const otherSession = await world.slack.session(other.id, "owner-bob");
    expect(idsOf(await otherSession.conversations())).toEqual(["CGEN2", "GPRIV2"]);
    await world.stop();
  });

  test("only channel data comes back, never a message, with the kinds the kit knows", async () => {
    const world = await createTestWorld();
    world.fake.say({ channel: "GPRIV1", user: "UCAROL", text: "never in a listing" });
    world.fake.join("CGEN1", "UALICE");
    const session = await alice(world);
    const page = await session.conversations({ types: ["private_channel", "im"] });
    expect(JSON.stringify(page)).not.toContain("never in a listing");
    expect(page.items.map((item) => item.kind).sort()).toEqual(["im", "im", "private_channel"]);
    const secret = page.items.find((item) => item.id === "GPRIV1");
    expect(secret).toEqual({
      id: "GPRIV1",
      kind: "private_channel",
      name: "secret",
      isPrivate: true,
      isExternallyShared: false,
      isMember: true,
      peerId: null,
    });
    // A direct message has no name, is private, and says who the other person is.
    expect(page.items.find((item) => item.id === "DAC1")).toMatchObject({
      name: null,
      kind: "im",
      isPrivate: true,
      isMember: true,
      peerId: "UCAROL",
    });
    expect((await session.conversations({ types: ["mpim"] })).items.map((item) => item.id)).toEqual(
      ["MPAC1"],
    );
    await world.stop();
  });

  test("a public channel the person has not joined is listed, and says so", async () => {
    const world = await createTestWorld();
    world.fake.addConversation({
      id: "CNEW1",
      teamId: "T1",
      kind: "public_channel",
      name: "elsewhere",
      members: ["UBOB"],
    });
    const session = await alice(world);
    const page = await session.conversations({ types: ["public_channel"] });
    expect(page.items.map((item) => [item.id, item.isMember])).toEqual([
      ["CGEN1", true],
      ["CNEW1", false],
    ]);
    await world.stop();
  });

  test("a channel shared outside the workspace says so", async () => {
    const world = await createTestWorld();
    world.fake.addConversation({
      id: "CEXT1",
      teamId: "T1",
      kind: "public_channel",
      name: "partners",
      members: ["UALICE"],
      externalTeams: ["T9"],
    });
    const session = await alice(world);
    const page = await session.conversations({ types: ["public_channel"] });
    expect(page.items.map((item) => [item.id, item.isExternallyShared])).toEqual([
      ["CGEN1", false],
      ["CEXT1", true],
    ]);
    await world.stop();
  });

  test("pages are followed from the cursor, each conversation once, and a call that stops early says so", async () => {
    const world = await createTestWorld();
    const session = await alice(world);
    const first = await session.conversations({ pageSize: 2, maxPages: 1 });
    expect(first.items).toHaveLength(2);
    expect(first.nextCursor).not.toBeNull();
    expect(first.complete).toBe(false);
    expect(first.cuts[0]?.reason).toBe("page_cap");
    const seen = first.items.map((item) => item.id);
    let cursor = first.nextCursor;
    for (let turn = 0; cursor !== null && turn < 10; turn++) {
      const next = await session.conversations({ pageSize: 2, maxPages: 1, cursor });
      seen.push(...next.items.map((item) => item.id));
      cursor = next.nextCursor;
    }
    expect(seen.sort()).toEqual(["CGEN1", "DAB1", "DAC1", "GPRIV1", "MPAC1"]);
    // One call that reads every page is whole.
    const whole = await session.conversations({ pageSize: 2 });
    expect(whole).toMatchObject({ complete: true, nextCursor: null, cuts: [] });
    expect(whole.items).toHaveLength(5);
    // Slack is asked for pages of at most 999 and at least 1.
    await session.conversations({ pageSize: 5_000, maxPages: 1 });
    await session.conversations({ pageSize: 0, maxPages: 1 });
    expect(
      listCalls(world)
        .slice(-2)
        .map((call) => call.params.limit),
    ).toEqual(["999", "1"]);
    await world.stop();
  });

  test("an archived channel is left out and an empty page with a cursor is not the end", async () => {
    const world = await createTestWorld();
    for (const id of ["C0A", "C0B", "C0C"])
      world.fake.addConversation({
        id,
        teamId: "T1",
        kind: "public_channel",
        name: id.toLowerCase(),
        members: ["UALICE"],
      });
    // Page size 1 in the order of creation: CGEN1, C0A (archived: the page comes back empty), C0B, C0C.
    world.fake.archive("C0A");
    const session = await alice(world);
    const page = await session.conversations({ types: ["public_channel"], pageSize: 1 });
    expect(page.items.map((item) => item.id)).toEqual(["CGEN1", "C0B", "C0C"]);
    expect(page.complete).toBe(true);
    expect(listCalls(world).every((call) => call.params.exclude_archived === "true")).toBe(true);
    await world.stop();
  });

  test("by default only the kinds the token has the scope for are asked", async () => {
    const world = await createTestWorld();
    const connection = await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "owner-alice",
      capabilities: ["public_channels", "private_channels"],
    });
    const session = await world.slack.session(connection.id, "owner-alice");
    expect(idsOf(await session.conversations())).toEqual(["CGEN1", "GPRIV1"]);
    expect(listCalls(world).at(-1)?.params.types).toBe("public_channel,private_channel");
    // Asking for a kind without its scope is Slack's refusal: nothing is listed and the cut says why.
    const refused = await session.conversations({ types: ["mpim"] });
    expect(refused).toMatchObject({ items: [], complete: false });
    expect(refused.cuts[0]).toEqual({ reason: "permission", detail: "missing_scope" });
    await world.stop();
  });

  test("the default kinds follow the `:read` scope, not the history scope of the token", async () => {
    const store = createMemoryConnectionStore();
    const world = await createTestWorld({ slackOptions: { store } });
    const connection = await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "owner-alice",
    });
    // This token can read the history of public channels but not list them, and can list private channels.
    await store.put(
      { ...connection, scopes: ["channels:history", "groups:read"] },
      connection.version,
    );
    const session = await world.slack.session(connection.id, "owner-alice");
    await session.conversations();
    expect(listCalls(world).at(-1)?.params.types).toBe("private_channel");
    await world.stop();
  });

  test("a failure that is not Slack's is thrown, not turned into a short list", async () => {
    const memory = createMemoryConnectionStore();
    let failOnce = false;
    const world = await createTestWorld({
      slackOptions: {
        store: {
          ...memory,
          get: async (id) => {
            if (failOnce) {
              failOnce = false;
              throw new Error("store down");
            }
            return memory.get(id);
          },
        },
      },
    });
    const session = await alice(world);
    failOnce = true;
    await expect(session.conversations()).rejects.toThrow("store down");
    await world.stop();
  });

  test("a list of kinds the kit does not know, or an empty one, is refused before Slack is asked", async () => {
    const world = await createTestWorld();
    const session = await alice(world);
    const calls = world.fake.calls().length;
    for (const types of [["channel"], [], ["public_channel", "bot"]])
      expect(
        isSlackError(
          await session.conversations({ types: types as never }).catch((error: unknown) => error),
          "validation",
        ),
      ).toBe(true);
    expect(world.fake.calls()).toHaveLength(calls);
    await world.stop();
  });

  test("a paused connection reads nothing, and a pause between two pages ends the list with no further page asked", async () => {
    const world = await createTestWorld();
    const session = await alice(world);
    await world.slack.connections.pause(session.connection.id, "owner-alice");
    const refused = await session.conversations().catch((error: unknown) => error);
    expect(isSlackError(refused, "forbidden")).toBe(true);
    expect(listCalls(world)).toHaveLength(0);
    await world.stop();

    // The pause lands while the first page is on its way back.
    let fake: FakeSlack | null = null;
    let pause: (() => Promise<unknown>) | null = null;
    const racing = await createTestWorld({
      onFake: (created) => void (fake = created),
      slackOptions: {
        fetch: async (url, init) => {
          const answer = await (fake as FakeSlack).fetch(url, init);
          if (url.includes("conversations.list") && pause) await pause();
          pause = null;
          return answer;
        },
      },
    });
    const racer = await alice(racing);
    pause = () => racing.slack.connections.pause(racer.connection.id, "owner-alice");
    const ended = await racer.conversations({ pageSize: 1 }).catch((error: unknown) => error);
    expect(isSlackError(ended, "forbidden")).toBe(true);
    expect(listCalls(racing)).toHaveLength(1);
    await racing.stop();
  });

  test("a page that fails ends the call with what was read, says it is not whole, and can be resumed from its cursor", async () => {
    const world = await createTestWorld();
    const session = await alice(world);
    // The second page is refused with a wait too long to be waited for.
    world.fake.failNext({
      method: "conversations.list",
      status: 429,
      retryAfterSeconds: 3_600,
      after: 1,
    });
    const page = await session.conversations({ pageSize: 2 });
    expect(page.items).toHaveLength(2);
    expect(page.complete).toBe(false);
    expect(page.cuts[0]?.reason).toBe("rate_limited");
    expect(page.nextCursor).not.toBeNull();
    world.fake.advance(3_600_000);
    const rest = await session.conversations({ pageSize: 2, cursor: page.nextCursor as string });
    expect(rest.complete).toBe(true);
    expect([...page.items, ...rest.items].map((item) => item.id).sort()).toEqual([
      "CGEN1",
      "DAB1",
      "DAC1",
      "GPRIV1",
      "MPAC1",
    ]);
    await world.stop();
  });
});

describe("a direct message and a person as Slack words them", () => {
  test("a direct message names the other person in the information and in the list, never the asker", async () => {
    const world = await createTestWorld();
    const session = await alice(world);
    expect((await session.conversation("DAC1")).peerId).toBe("UCAROL");
    const carol = await world.connect({ appId: "A1", userId: "UCAROL", ownerId: "owner-carol" });
    const carolSession = await world.slack.session(carol.id, "owner-carol");
    expect((await carolSession.conversation("DAC1")).peerId).toBe("UALICE");
    expect(
      (await carolSession.conversations({ types: ["im"] })).items.map((item) => item.peerId),
    ).toEqual(["UALICE"]);
    // A conversation with oneself names oneself, as Slack does.
    world.fake.addConversation({ id: "DSELF1", teamId: "T1", kind: "im", members: ["UCAROL"] });
    expect((await carolSession.conversation("DSELF1")).peerId).toBe("UCAROL");
    await world.stop();
  });

  test("the fake words a direct message as the documentation does: no name, no membership flag, no privacy flag", async () => {
    let fake: FakeSlack | null = null;
    const bodies: Record<string, unknown>[] = [];
    const world = await createTestWorld({
      onFake: (created) => void (fake = created),
      slackOptions: {
        fetch: async (url, init) => {
          const answer = await (fake as FakeSlack).fetch(url, init);
          bodies.push(
            (await answer
              .clone()
              .json()
              .catch(() => ({}))) as Record<string, unknown>,
          );
          return answer;
        },
      },
    });
    const session = await alice(world);
    await session.conversation("DAC1");
    await session.conversations({ types: ["im"] });
    const shapes = bodies.flatMap((body) =>
      body.channel ? [body.channel] : ((body.channels as object[] | undefined) ?? []),
    ) as Record<string, unknown>[];
    expect(shapes.length).toBeGreaterThanOrEqual(3);
    for (const shape of shapes) {
      expect(shape.is_im).toBe(true);
      expect(typeof shape.user).toBe("string");
      for (const field of ["name", "is_member", "is_private"]) expect(field in shape).toBe(false);
    }
    await world.stop();
  });

  test("a person is asked for by one id: a list, a blank or a malformed id never reaches Slack", async () => {
    const world = await createTestWorld();
    const session = await alice(world);
    const calls = world.fake.calls().length;
    for (const id of ["UBOB,UCAROL", "", "   ", "ubob", "U BOB"])
      expect(
        isSlackError(await session.person(id).catch((error: unknown) => error), "validation"),
      ).toBe(true);
    expect(world.fake.calls()).toHaveLength(calls);
    expect((await session.person("UBOB")).id).toBe("UBOB");
    await world.stop();
  });
});

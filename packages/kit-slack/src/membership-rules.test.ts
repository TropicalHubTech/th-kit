// Who is in a conversation is read from Slack when the decision is made, with one person's token, and every place that asks "may this
// person have it" uses the same two functions. Each test here protects one rule of that.
import { describe, expect, test } from "bun:test";
import { peopleIn } from "./audience.ts";
import type { Caller } from "./caller.ts";
import { SlackError, type SlackErrorKind } from "./errors.ts";
import { createMemoryConnectionStore } from "./memory.ts";
import { parseEvent } from "./events.ts";
import { createTestWorld, type FakeSlack, type TestWorld } from "./testing.ts";
import type { AccessChanged, Undelivered } from "./listener.ts";
import type { ConnectionStore, ListeningSpec, SlackConnection } from "./types.ts";

const everything = { kinds: ["public_channel", "private_channel", "im", "mpim"] } as const;
const tick = (ms = 0) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const person = (userId: string): SlackConnection => ({
  id: `A1:T1:${userId}`,
  appId: "A1",
  teamId: "T1",
  slackUserId: userId,
  ownerId: `owner-${userId}`,
  status: "active",
  scopes: ["groups:history", "groups:read"],
  listening: { kinds: ["private_channel"] },
  createdAt: 0,
  version: 1,
});

describe("who asks, and what an answer means", () => {
  type Answer = { members: string[]; next?: string } | SlackErrorKind | "broken" | "throws";
  /** Callers that answer per person; `asked` is the order in which people were asked. */
  function askers(answers: Record<string, Answer[]>) {
    const asked: string[] = [];
    const callers = async (connectionId: string): Promise<Caller> => {
      const userId = connectionId.split(":")[2] as string;
      if (answers[userId]?.[0] === "throws") throw new Error("the store is down");
      return {
        call: async () => {
          asked.push(userId);
          const answer = answers[userId]?.shift() ?? "not_found";
          if (answer === "broken") return { ok: true };
          if (typeof answer === "string")
            throw new SlackError({
              kind: answer as SlackErrorKind,
              operation: "conversations.members",
              hint: "no",
              // The two answers Slack gives to somebody who is not in the conversation.
              ...(answer === "not_found" ? { code: "channel_not_found" } : {}),
              ...(answer === "forbidden" ? { code: "not_in_channel" } : {}),
            });
          return {
            ok: true,
            members: answer.members,
            response_metadata: { next_cursor: answer.next ?? "" },
          };
        },
      } as unknown as Caller;
    };
    return { callers, asked };
  }
  const read = (
    callers: (id: string) => Promise<Caller>,
    users: string[],
    hint: string | null = null,
  ) =>
    peopleIn({
      callers,
      candidates: users.map(person),
      channelId: "G1",
      hint,
    });

  test("the person the event names first is asked first, and the others only when that one cannot answer", async () => {
    const { callers, asked } = askers({ UA: [{ members: ["UA", "UB", "UC"] }] });
    expect(await read(callers, ["UB", "UC", "UA"], "UA")).toEqual(["UA", "UB", "UC"]);
    expect(asked).toEqual(["UA"]);
  });

  test("a person who is refused, or who is not in the list, hands the question to the next", async () => {
    for (const kind of ["not_found", "forbidden", "auth", "missing_scope"] as const) {
      const { callers, asked } = askers({ UA: [kind], UB: [{ members: ["UB", "UC"] }] });
      expect(await read(callers, ["UA", "UB"])).toEqual(["UB", "UC"]);
      expect(asked).toEqual(["UA", "UB"]);
    }
    const left = askers({ UA: [{ members: ["UC"] }], UB: [{ members: ["UB", "UC"] }] });
    expect(await read(left.callers, ["UA", "UB"])).toEqual(["UB", "UC"]);
  });

  test("when every person says they are not in it, nobody is confirmed: an empty list, not an answer that is not known", async () => {
    const { callers, asked } = askers({ UA: ["not_found"], UB: ["forbidden"] });
    expect(await read(callers, ["UA", "UB"])).toEqual([]);
    expect(asked).toEqual(["UA", "UB"]);
  });

  test("a refusal that is about the token or the policy and not about the conversation is not an answer that nobody is in it", async () => {
    for (const code of [
      "access_denied",
      "team_access_not_granted",
      "no_permission",
      "restricted_action",
    ]) {
      const callers = async (): Promise<Caller> =>
        ({
          call: async () => {
            throw new SlackError({
              kind: "forbidden",
              operation: "conversations.members",
              hint: "no",
              code,
            });
          },
        }) as unknown as Caller;
      expect(await read(callers, ["UA"])).toBeNull();
    }
  });

  test("a person who could not answer, a list that contradicts itself or nobody to ask is not known, never an empty list", async () => {
    for (const kind of ["auth", "missing_scope"] as const) {
      const { callers } = askers({ UA: ["not_found"], UB: [kind] });
      expect(await read(callers, ["UA", "UB"])).toBeNull();
    }
    const contradicts = askers({ UA: [{ members: ["UC"] }], UB: ["not_found"] });
    expect(await read(contradicts.callers, ["UA", "UB"])).toBeNull();
    expect(await read(contradicts.callers, [])).toBeNull();
  });

  test("a failure that is not about the person ends the question: nobody else is asked", async () => {
    for (const answer of ["unavailable", "rate_limited", "validation", "broken"] as const) {
      const { callers, asked } = askers({ UA: [answer], UB: [{ members: ["UB"] }] });
      expect(await read(callers, ["UA", "UB"])).toBeNull();
      expect(asked).toEqual(["UA"]);
    }
    const down = askers({ UA: ["throws"], UB: [{ members: ["UB"] }] });
    expect(await read(down.callers, ["UA", "UB"])).toBeNull();
  });

  test("a list that is not whole ends the question too, and a continuation is followed to its end", async () => {
    const whole = askers({
      UA: [{ members: ["UA"], next: "p2" }, { members: ["UB"], next: "p3" }, { members: ["UC"] }],
    });
    expect(await read(whole.callers, ["UA"])).toEqual(["UA", "UB", "UC"]);
    expect(whole.asked).toEqual(["UA", "UA", "UA"]);
    const repeated = askers({
      UA: [
        { members: ["UA"], next: "same" },
        { members: ["UB"], next: "same" },
      ],
      UB: [{ members: ["UB"] }],
    });
    expect(await read(repeated.callers, ["UA", "UB"])).toBeNull();
    expect(repeated.asked).toEqual(["UA", "UA"]);
  });
});

describe("a private conversation with more people than a page holds", () => {
  test("every page is read, and a person on the last one is in", async () => {
    const world = await createTestWorld({ listen: { maintainEveryMs: 0 } });
    const crowd = Array.from({ length: 450 }, (_, index) => `UX${String(index).padStart(3, "0")}`);
    world.fake.addUser({ id: "UEND", teamId: "T1", name: "end" });
    world.fake.addConversation({
      id: "GBIG1",
      teamId: "T1",
      kind: "private_channel",
      name: "big",
      members: [...crowd, "UEND"],
    });
    const last = await world.connect({
      appId: "A1",
      userId: "UEND",
      ownerId: "owner-end",
      hears: everything,
    });
    world.fake.say({ channel: "GBIG1", user: "UEND", text: "last page" });
    await world.settle();
    expect(world.delivered.map((item) => item.visibleTo)).toEqual([[last.id]]);
    expect(
      world.fake.calls().filter((call) => call.method === "conversations.members"),
    ).toHaveLength(3);
    await world.stop();
  });
});

describe("a retry asks who is in the conversation again", () => {
  async function leaverWorld(onFirstAttempt: (world: TestWorld) => void) {
    let attempts = 0;
    const failures: unknown[] = [];
    const seen: string[][] = [];
    let world: TestWorld | null = null;
    world = await createTestWorld({
      listen: {
        maintainEveryMs: 0,
        deliveryAttempts: 2,
        onDeliveryFailed: (_id, error) => void failures.push(error),
        onMessage: async (message) => {
          attempts += 1;
          seen.push(message.visibleTo);
          if (attempts === 1) {
            onFirstAttempt(world as TestWorld);
            throw new Error("the project fails once");
          }
        },
      },
    });
    for (const id of ["UP01", "UP02"]) {
      world.fake.addUser({ id, teamId: "T1", name: id.toLowerCase() });
      world.fake.join("GPRIV1", id);
      await world.connect({ appId: "A1", userId: id, ownerId: `owner-${id}`, hears: everything });
    }
    return { world, seen, failures };
  }

  test("somebody who left while the first attempt ran is not handed the second", async () => {
    const { world, seen } = await leaverWorld((made) => made.fake.leave("GPRIV1", "UP02"));
    world.fake.say({ channel: "GPRIV1", user: "UCAROL", text: "retried" });
    await world.settle();
    await tick(30);
    expect(seen).toEqual([["A1:T1:UP01", "A1:T1:UP02"], ["A1:T1:UP01"]]);
    await world.stop();
  });

  test("when it cannot be read the message is not delivered blind, and the project hears of the failure", async () => {
    const { world, seen, failures } = await leaverWorld((made) =>
      made.fake.failNext({ method: "conversations.members", status: 500, times: 100 }),
    );
    world.fake.say({ channel: "GPRIV1", user: "UCAROL", text: "retried" });
    await world.settle();
    await tick(30);
    expect(seen).toHaveLength(1);
    expect(failures).toHaveLength(1);
    await world.stop();
  });
});

describe("a public channel is delivered only to who Slack says may see it", () => {
  test("a guest who is in none of it is not handed it, while a person who is not a member is", async () => {
    const world = await createTestWorld({
      fakeOptions: { publicEventsToEveryone: true },
      listen: { maintainEveryMs: 0 },
    });
    world.fake.addUser({ id: "UGUEST", teamId: "T1", name: "guest", isGuest: true });
    world.fake.addUser({ id: "UDAVE", teamId: "T1", name: "dave" });
    const alice = await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "owner-alice",
      hears: everything,
    });
    const dave = await world.connect({
      appId: "A1",
      userId: "UDAVE",
      ownerId: "owner-dave",
      hears: everything,
    });
    await world.connect({
      appId: "A1",
      userId: "UGUEST",
      ownerId: "owner-guest",
      hears: everything,
    });
    world.fake.say({ channel: "CGEN1", user: "UCAROL", text: "for everybody who can read it" });
    await world.settle();
    expect(world.delivered).toHaveLength(1);
    expect([...(world.delivered[0]?.visibleTo ?? [])].sort()).toEqual([alice.id, dave.id].sort());
    await world.stop();
  });
});

describe("whoever answers for a person is checked on what the store returned", () => {
  /** A store that, once told to, answers every question with Bob's connection, as a bug in the project's own store could. */
  function mixedUpStore(): { store: ConnectionStore; mixUp: () => void } {
    const inner = createMemoryConnectionStore();
    let foreign = false;
    const store: ConnectionStore = {
      ...inner,
      get: async (id) => (await inner.get(foreign ? "A1:T1:UBOB" : id)) ?? null,
      listByOwner: async (ownerId) => inner.listByOwner(foreign ? "owner-bob" : ownerId),
    };
    return { store, mixUp: () => void (foreign = true) };
  }

  test("a record of another owner, or another id, is never taken for the person's: not found", async () => {
    const mixed = mixedUpStore();
    const world = await createTestWorld({ slackOptions: { store: mixed.store } });
    const alice = await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "owner-alice",
      hears: everything,
    });
    await world.connect({ appId: "A1", userId: "UBOB", ownerId: "owner-bob", hears: everything });
    expect((await world.slack.sessionFor("owner-alice")).connection.id).toBe(alice.id);
    expect(await world.slack.connections.listByOwner("owner-alice")).toHaveLength(1);
    mixed.mixUp();
    expect(await world.slack.connections.listByOwner("owner-alice")).toEqual([]);
    await expect(world.slack.sessionFor("owner-alice")).rejects.toMatchObject({
      kind: "not_found",
    });
    await expect(world.slack.session(alice.id, "owner-alice")).rejects.toMatchObject({
      kind: "not_found",
    });
    await expect(world.slack.connections.get(alice.id, "owner-alice")).rejects.toMatchObject({
      kind: "not_found",
    });
    await world.stop();
  });

  test("a connection of another app, or of another workspace of the same app, handed back for this one is not listened for", async () => {
    const inner = createMemoryConnectionStore();
    const store: ConnectionStore = {
      ...inner,
      listByTeam: async (appId, teamId) => {
        const own = await inner.listByTeam(appId, teamId);
        return [
          ...own,
          ...own.flatMap((connection) => [
            { ...connection, id: "stranger-app", appId: "A2" },
            { ...connection, id: "stranger-team", teamId: "T2" },
          ]),
        ];
      },
    };
    const undelivered: unknown[] = [];
    const world = await createTestWorld({
      slackOptions: { store },
      listen: { onUndelivered: (item) => void undelivered.push(item) },
    });
    const alice = await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "owner-alice",
      hears: everything,
    });
    world.fake.say({ channel: "GPRIV1", user: "UCAROL", text: "mixed list" });
    await world.settle();
    expect(world.delivered.map((item) => item.visibleTo)).toEqual([[alice.id]]);
    expect(undelivered).toEqual([]);
    await world.stop();
  });

  test("a connection of another workspace handed back for this one is not listened for", async () => {
    const inner = createMemoryConnectionStore();
    const store: ConnectionStore = {
      ...inner,
      listByTeam: async (appId, teamId) => [
        ...(await inner.listByTeam(appId, teamId)),
        ...(await inner.listByTeam("A2", "T2")),
      ],
    };
    const undelivered: unknown[] = [];
    const world = await createTestWorld({
      slackOptions: { store },
      listen: { onUndelivered: (item) => void undelivered.push(item) },
    });
    // Alice is in GPRIV1 and paused, so Slack sends its events; the only other connection is Bob's, in the other workspace.
    const alice = await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "owner-alice",
      hears: everything,
    });
    await world.slack.connections.pause(alice.id, "owner-alice");
    await world.connect({ appId: "A2", userId: "UBOB", ownerId: "owner-bob2", hears: everything });
    world.fake.say({ channel: "GPRIV1", user: "UCAROL", text: "workspace one" });
    await world.settle();
    expect(world.delivered).toEqual([]);
    expect(undelivered).toEqual([]);
    expect(await world.slack.recheckAudience({ appId: "A1", channelId: "GPRIV1" })).toEqual({
      canSee: [],
      cannotSee: [alice.id],
      unknown: [],
    });
    await world.stop();
  });
});

describe("what a person who is not listening still hears, and what nobody is told", () => {
  test("a paused connection, one that hears nothing and one that excluded the channel are each told they lost access", async () => {
    const changes: AccessChanged[] = [];
    const world = await createTestWorld({
      listen: { maintainEveryMs: 0, onAccessChanged: (change) => void changes.push(change) },
    });
    for (const id of ["UP01", "UP02", "UP03"]) {
      world.fake.addUser({ id, teamId: "T1", name: id.toLowerCase() });
      world.fake.join("GPRIV1", id);
    }
    const paused = await world.connect({
      appId: "A1",
      userId: "UP01",
      ownerId: "owner-1",
      hears: everything,
    });
    await world.slack.connections.pause(paused.id, "owner-1");
    await world.connect({ appId: "A1", userId: "UP02", ownerId: "owner-2", hears: { kinds: [] } });
    await world.connect({
      appId: "A1",
      userId: "UP03",
      ownerId: "owner-3",
      hears: { kinds: ["private_channel"], excludeChannels: ["GPRIV1"] },
    });
    for (const user of ["UP01", "UP02", "UP03"]) {
      world.fake.leaveWithEvent("GPRIV1", user);
      await world.settle();
    }
    expect(changes.map((change) => change.affected)).toEqual([
      [{ connectionId: "A1:T1:UP01", ownerId: "owner-1" }],
      [{ connectionId: "A1:T1:UP02", ownerId: "owner-2" }],
      [{ connectionId: "A1:T1:UP03", ownerId: "owner-3" }],
    ]);
    await world.stop();
  });
});

describe("a conversation nobody listens to leaves no trace", () => {
  test("the store of keys is asked about a message only once somebody listens to its conversation", async () => {
    const claimed: string[] = [];
    const world = await createTestWorld({
      listen: {
        maintainEveryMs: 0,
        dedupe: {
          claim: async (key) => (claimed.push(key), true),
          release: async () => undefined,
        },
      },
    });
    const carol = await world.connect({
      appId: "A1",
      userId: "UCAROL",
      ownerId: "owner-carol",
      hears: everything,
    });
    await world.slack.connections.pause(carol.id, "owner-carol");
    world.fake.say({ channel: "GPRIV1", user: "UALICE", text: "nobody listens" });
    await world.settle();
    expect(claimed).toEqual([]);
    expect(world.delivered).toEqual([]);
    await world.slack.connections.resume(carol.id, "owner-carol");
    world.fake.say({ channel: "GPRIV1", user: "UALICE", text: "somebody listens" });
    await world.settle();
    expect(claimed).toHaveLength(2);
    expect(world.delivered).toHaveLength(1);
    await world.stop();
  });
});

describe("an audience that cannot be read is not guessed at", () => {
  test("the recheck does not know, for a group chat with chosen peers and for a private channel alike", async () => {
    const world = await createTestWorld({ listen: { maintainEveryMs: 0 } });
    const alice = await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "owner-alice",
      hears: { kinds: ["private_channel", "mpim"], directPeers: ["UBOB", "UCAROL"] },
    });
    world.fake.failNext({ method: "conversations.members", status: 500, times: 100 });
    for (const channelId of ["MPAC1", "GPRIV1"])
      expect(await world.slack.recheckAudience({ appId: "A1", channelId })).toEqual({
        canSee: [],
        cannotSee: [],
        unknown: [alice.id],
      });
    await world.stop();
  });
});

/** A world whose answers from Slack can be rewritten and whose every answer can trigger something (a pause, a change of listening). */
async function hooked(
  options: Parameters<typeof createTestWorld>[0],
  after: (url: string, answer: Response) => Promise<Response | void> | Response | void,
) {
  let fake: FakeSlack | null = null;
  const world = await createTestWorld({
    ...options,
    onFake: (created) => void (fake = created),
    slackOptions: {
      ...options?.slackOptions,
      fetch: async (url, init) => {
        const answer = await (fake as FakeSlack).fetch(url, init);
        return (await after(String(url), answer)) ?? answer;
      },
    },
  });
  return world;
}
const membersCalls = (world: TestWorld) =>
  world.fake.calls().filter((call) => call.method === "conversations.members");

describe("the person the event names first is asked first, and only that", () => {
  /** Dave is connected first and is not in GPRIV1; Alice is, and Slack names her in the event. */
  async function daveThenAlice() {
    const world = await createTestWorld({ listen: { socket: false, maintainEveryMs: 0 } });
    world.fake.addUser({ id: "UDAVE", teamId: "T1", name: "dave" });
    await world.connect({ appId: "A1", userId: "UDAVE", ownerId: "owner-dave", hears: everything });
    const alice = await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "owner-alice",
      hears: everything,
    });
    world.fake.say({ channel: "GPRIV1", user: "UCAROL", text: "named" });
    const payload = world.fake.emitted().at(-1)?.payload as {
      authorizations: { team_id: string; user_id: string }[];
    };
    return { world, alice, payload };
  }

  test("the one it names is asked first: one question, not two", async () => {
    const { world, alice, payload } = await daveThenAlice();
    expect(payload.authorizations[0]?.user_id).toBe("UALICE");
    await world.slack.listener.receive("A1", payload);
    expect(world.delivered.map((item) => item.visibleTo)).toEqual([[alice.id]]);
    expect(membersCalls(world)).toHaveLength(1);
    await world.stop();
  });

  test("a person named in another workspace is not the one of this workspace with the same id: the order is the connections'", async () => {
    const { world, alice, payload } = await daveThenAlice();
    const other = structuredClone(payload) as typeof payload & {
      event_id: string;
      event: { ts: string };
    };
    other.authorizations = [{ team_id: "T2", user_id: "UALICE" }];
    other.event_id = "EvOther";
    other.event.ts = "1.000001";
    await world.slack.listener.receive("A1", other);
    expect(world.delivered.map((item) => item.visibleTo)).toEqual([[alice.id]]);
    expect(membersCalls(world)).toHaveLength(2);
    await world.stop();
  });

  test("an installation of a bot, or no installation, names nobody", () => {
    const event = (authorizations: unknown) =>
      parseEvent({
        type: "event_callback",
        api_app_id: "A1",
        event_id: "Ev1",
        authorizations,
        event: { type: "message", channel: "G1", channel_type: "group", ts: "1.000001", text: "x" },
      });
    const first = (authorizations: unknown) =>
      (event(authorizations) as { firstAuthorized: unknown }).firstAuthorized;
    expect(first([{ team_id: "T1", user_id: "UALICE", is_bot: false }])).toEqual({
      teamId: "T1",
      userId: "UALICE",
    });
    expect(first([{ team_id: "T1", user_id: "UBOT", is_bot: true }])).toBeNull();
    expect(first([{ team_id: "T1" }])).toBeNull();
    expect(first([])).toBeNull();
    expect(first(undefined)).toBeNull();
  });
});

describe("a public channel is never asked for its members", () => {
  test("not to deliver it, nor to deliver it again, nor to read it, nor to recheck who sees it", async () => {
    let attempts = 0;
    const world = await createTestWorld({
      listen: {
        maintainEveryMs: 0,
        deliveryAttempts: 2,
        onMessage: async () => {
          if (++attempts === 1) throw new Error("the project fails once");
        },
      },
    });
    const alice = await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "owner-alice",
      hears: everything,
    });
    world.fake.say({ channel: "CGEN1", user: "UCAROL", text: "public" });
    await world.settle();
    await tick(30);
    expect(attempts).toBe(2);
    const session = await world.slack.session(alice.id, "owner-alice");
    await session.read("CGEN1");
    await world.slack.recheckAudience({ appId: "A1", channelId: "CGEN1" });
    expect(membersCalls(world)).toEqual([]);
    await world.stop();
  });
});

describe("what the store hands back is the connection that was asked for", () => {
  const changes: [string, Partial<SlackConnection>][] = [
    ["workspace", { teamId: "T2" }],
    ["app", { appId: "A2" }],
    ["id", { id: "A1:T1:UBOB" }],
  ];
  for (const [name, change] of changes)
    test(`a record of another ${name} is not judged in its place: nothing is delivered, nobody is told`, async () => {
      let altered = false;
      const inner = createMemoryConnectionStore();
      const store: ConnectionStore = {
        ...inner,
        get: async (id) => {
          const found = await inner.get(id);
          return found && altered ? { ...found, ...change } : found;
        },
      };
      const undelivered: Undelivered[] = [];
      const world = await hooked(
        {
          slackOptions: { store },
          listen: { maintainEveryMs: 0, onUndelivered: (item) => void undelivered.push(item) },
        },
        (url) => void (url.includes("conversations.members") && (altered = true)),
      );
      await world.connect({
        appId: "A1",
        userId: "UALICE",
        ownerId: "owner-alice",
        hears: everything,
      });
      world.fake.say({ channel: "GPRIV1", user: "UCAROL", text: "after the store mixed up" });
      await world.settle();
      expect(world.delivered).toEqual([]);
      expect(undelivered).toEqual([]);
      await world.stop();
    });

  test("a session is never opened on the record of another connection of the same owner", async () => {
    let mixed = false;
    const inner = createMemoryConnectionStore();
    const store: ConnectionStore = {
      ...inner,
      get: async (id) => inner.get(mixed && id === "A1:T1:UALICE" ? "A2:T2:UALICE" : id),
    };
    const world = await createTestWorld({ slackOptions: { store } });
    for (const appId of ["A1", "A2"] as const)
      await world.connect({ appId, userId: "UALICE", ownerId: "owner-alice", hears: everything });
    mixed = true;
    await expect(world.slack.session("A1:T1:UALICE", "owner-alice")).rejects.toMatchObject({
      kind: "not_found",
    });
    await expect(world.slack.connections.get("A1:T1:UALICE", "owner-alice")).rejects.toMatchObject({
      kind: "not_found",
    });
    expect((await world.slack.session("A2:T2:UALICE", "owner-alice")).connection.id).toBe(
      "A2:T2:UALICE",
    );
    await world.stop();
  });
});

describe("why a message was not delivered is said as it was", () => {
  async function receiving(hears: ListeningSpec, channel: string) {
    const world = await createTestWorld({ listen: { socket: false, maintainEveryMs: 0 } });
    world.fake.addUser({ id: "UDAVE", teamId: "T1", name: "dave" });
    await world.connect({ appId: "A1", userId: "UALICE", ownerId: "owner-alice", hears });
    return { world, say: () => void world.fake.say({ channel, user: "UCAROL", text: "x" }) };
  }

  test("somebody who is not allowed the people of the chat", async () => {
    const { world, say } = await receiving({ kinds: ["im"], directPeers: ["UBOB"] }, "DAC1");
    say();
    const event = world.fake.emitted().at(-1);
    expect(await world.slack.listener.receive("A1", event?.payload)).toEqual({
      status: "dropped",
      reason: "direct_peer_not_allowed",
    });
    await world.stop();
  });

  test("somebody who is not in the chat, even when another person of it refuses the people in it", async () => {
    const { world, say } = await receiving({ kinds: ["mpim"], directPeers: ["UZZZZZ"] }, "MPAC1");
    await world.connect({
      appId: "A1",
      userId: "UDAVE",
      ownerId: "owner-dave",
      hears: { kinds: ["mpim"] },
    });
    say();
    const event = world.fake.emitted().at(-1);
    expect(await world.slack.listener.receive("A1", event?.payload)).toEqual({
      status: "dropped",
      reason: "not_a_member",
    });
    await world.stop();
  });
});

describe("a person who excluded channels is asked about the conversation, once they are known to be in it", () => {
  test("a person Slack says cannot see it is out, in silence; one it could not answer for is told", async () => {
    let mode: "gone" | "down" = "gone";
    const undelivered: Undelivered[] = [];
    const world = await hooked(
      {
        listen: { maintainEveryMs: 0, onUndelivered: (item) => void undelivered.push(item) },
      },
      async (url, answer) =>
        url.includes("conversations.info") && answer.ok
          ? new Response(
              JSON.stringify({
                ok: false,
                error: mode === "gone" ? "channel_not_found" : "fatal_error",
              }),
              { status: 200 },
            )
          : undefined,
    );
    world.fake.addUser({ id: "UP01", teamId: "T1", name: "p1" });
    world.fake.join("GPRIV1", "UP01");
    const alice = await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "owner-alice",
      hears: everything,
    });
    const excluding = await world.connect({
      appId: "A1",
      userId: "UP01",
      ownerId: "owner-p1",
      hears: { ...everything, excludeChannels: ["CGEN1"] },
    });
    world.fake.say({ channel: "GPRIV1", user: "UCAROL", text: "first" });
    await world.settle();
    expect(world.delivered.map((item) => item.visibleTo)).toEqual([[alice.id]]);
    expect(undelivered).toEqual([]);
    mode = "down";
    world.fake.say({ channel: "GPRIV1", user: "UCAROL", text: "second" });
    await world.settle();
    expect(world.delivered.at(-1)?.visibleTo).toEqual([alice.id]);
    expect(undelivered.map((item) => item.connections.map((pair) => pair.connectionId))).toEqual([
      [excluding.id],
    ]);
    await world.stop();
  });

  test("an exclusion made while the conversation was being read counts, by the names it was read with", async () => {
    let change: (() => Promise<unknown>) | null = null;
    const world = await hooked({ listen: { maintainEveryMs: 0 } }, async (url) => {
      if (url.includes("conversations.info") && change) {
        const run = change;
        change = null;
        await run();
      }
    });
    // Another channel that carries the same name as the private one.
    world.fake.addConversation({
      id: "GSAME1",
      teamId: "T1",
      kind: "private_channel",
      name: "secret",
      members: ["UALICE"],
    });
    const alice = await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "owner-alice",
      hears: { ...everything, excludeChannels: ["CGEN1"] },
    });
    change = () =>
      world.slack.connections.setListening(alice.id, "owner-alice", {
        ...everything,
        excludeChannels: ["GSAME1"],
      });
    world.fake.say({ channel: "GPRIV1", user: "UCAROL", text: "excluded meanwhile" });
    await world.settle();
    expect(world.delivered).toEqual([]);
    await world.stop();
  });

  test("the recheck judges the names too: a channel whose id changed without its event is not seen by who excluded it", async () => {
    const world = await createTestWorld({ listen: { maintainEveryMs: 0 } });
    const alice = await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "owner-alice",
      hears: { ...everything, excludeChannels: ["GPRIV1"] },
    });
    world.fake.dropNextEvent();
    world.fake.changeChannelId("GPRIV1", "GNEW1");
    await world.settle();
    expect(await world.slack.recheckAudience({ appId: "A1", channelId: "GNEW1" })).toEqual({
      canSee: [],
      cannotSee: [alice.id],
      unknown: [],
    });
    await world.stop();
  });
});

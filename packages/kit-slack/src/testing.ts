// What a test of code built on this kit needs: the fake Slack, a world with two workspaces and the people in them, and a
// conformance suite that every implementation of the session must keep. No call leaves the process.
import { describe, expect, test } from "bun:test";
import {
  createSlack,
  type ListenOptions,
  type Listening,
  type Slack,
  type SlackOptions,
  type SlackSession,
} from "./client.ts";
import { createFakeSlack, type FakeSlack } from "./fake.ts";
import type { DeliveredMessage } from "./listener.ts";
import { createMemoryConnectionStore, createMemoryStateStore } from "./memory.ts";
import { emptyMarker } from "./reading.ts";
import type { SlackCapability } from "./scopes.ts";
import { scopesFor } from "./scopes.ts";
import type { ListeningSpec, SlackConnection } from "./types.ts";
import { isSlackError } from "./errors.ts";

export {
  createFakeSlack,
  type FakeApp,
  type FakeConversationInput,
  type FakeFailure,
  type FakeKind,
  type FakeSlack,
  type FakeSlackOptions,
  type FakeUserInput,
} from "./fake.ts";

export const ALL_CAPABILITIES: readonly SlackCapability[] = [
  "public_channels",
  "private_channels",
  "direct_messages",
  "group_direct_messages",
  "people",
  "send",
  "send_direct",
  "react",
  "files_read",
  "files_write",
];

export interface TestPerson {
  ownerId: string;
  userId: string;
  teamId: string;
  appId: string;
  connectionId: string;
}

export interface TestWorld {
  fake: FakeSlack;
  slack: Slack;
  delivered: DeliveredMessage[];
  listening: Listening;
  /** The kit logged these (fixed keys only). */
  logs: Record<string, string | number | boolean | null>[];
  /** Connects a person of the world through the real OAuth flow, and says what they hear. */
  connect(input: {
    appId: string;
    userId: string;
    ownerId: string;
    capabilities?: readonly SlackCapability[];
    hears?: ListeningSpec;
    /** Also installs the bot of the app. */
    bot?: boolean;
  }): Promise<SlackConnection>;
  /** Lets everything in flight finish. */
  settle(): Promise<void>;
  stop(): Promise<void>;
}

/**
 * Two workspaces, each with its own internal app. The same Slack user id `UALICE` exists in both, on purpose: a user id alone
 * never names a person across workspaces.
 *
 * T1: UALICE, UBOB, UCAROL. Channels: CGEN1 (public, all), GPRIV1 (private: alice and carol), DAC1 (alice and carol),
 * DAB1 (alice and bob), MPAC1 (group of alice, bob, carol).
 * T2: UALICE, UBOB. Channels: CGEN2 (public), GPRIV2 (private: bob).
 */
export async function createTestWorld(
  options: {
    historyPageMax?: number;
    rotation?: boolean;
    authorizationPageSize?: number;
    overbroadAudience?: boolean;
    slackOptions?: Partial<SlackOptions>;
    listen?: Partial<ListenOptions>;
    onFake?: (fake: FakeSlack) => void;
  } = {},
): Promise<TestWorld> {
  const fake = createFakeSlack({
    apps: [
      {
        appId: "A1",
        teamId: "T1",
        clientId: "cid1",
        clientSecret: "secret1",
        appToken: "xapp-1",
        ...(options.rotation ? { rotation: true } : {}),
      },
      {
        appId: "A2",
        teamId: "T2",
        clientId: "cid2",
        clientSecret: "secret2",
        appToken: "xapp-2",
        ...(options.rotation ? { rotation: true } : {}),
      },
    ],
    ...(options.overbroadAudience ? { overbroadAudience: true } : {}),
    ...(options.historyPageMax ? { historyPageMax: options.historyPageMax } : {}),
    ...(options.authorizationPageSize
      ? { authorizationPageSize: options.authorizationPageSize }
      : {}),
  });
  options.onFake?.(fake);
  for (const [id, teamId] of [
    ["UALICE", "T1"],
    ["UBOB", "T1"],
    ["UCAROL", "T1"],
    ["UALICE", "T2"],
    ["UBOB", "T2"],
  ] as const)
    fake.addUser({ id, teamId, name: id.slice(1).toLowerCase() });
  fake.addConversation({
    id: "CGEN1",
    teamId: "T1",
    kind: "public_channel",
    name: "general",
    members: ["UALICE", "UBOB", "UCAROL"],
  });
  fake.addConversation({
    id: "GPRIV1",
    teamId: "T1",
    kind: "private_channel",
    name: "secret",
    members: ["UALICE", "UCAROL"],
  });
  fake.addConversation({ id: "DAC1", teamId: "T1", kind: "im", members: ["UALICE", "UCAROL"] });
  fake.addConversation({ id: "DAB1", teamId: "T1", kind: "im", members: ["UALICE", "UBOB"] });
  fake.addConversation({
    id: "MPAC1",
    teamId: "T1",
    kind: "mpim",
    members: ["UALICE", "UBOB", "UCAROL"],
  });
  fake.addConversation({
    id: "CGEN2",
    teamId: "T2",
    kind: "public_channel",
    name: "general",
    members: ["UALICE", "UBOB"],
  });
  fake.addConversation({
    id: "GPRIV2",
    teamId: "T2",
    kind: "private_channel",
    name: "secret",
    members: ["UBOB"],
  });

  const logs: TestWorld["logs"] = [];
  const delivered: DeliveredMessage[] = [];
  const slack = createSlack({
    apps: [
      { appId: "A1", teamId: "T1", clientId: "cid1", clientSecret: "secret1", appToken: "xapp-1" },
      { appId: "A2", teamId: "T2", clientId: "cid2", clientSecret: "secret2", appToken: "xapp-2" },
    ],
    store: createMemoryConnectionStore(),
    states: createMemoryStateStore(),
    fetch: fake.fetch,
    now: fake.now,
    sleep: async (ms) => fake.advance(ms),
    log: (entry) => logs.push(entry),
    ...options.slackOptions,
  });
  const listening = await slack.listen({
    onMessage: async (message) => void delivered.push(message),
    createSocket: (url) => fake.createSocket(url),
    random: () => 0,
    ...options.listen,
  });

  const settle = async () => {
    for (let round = 0; round < 3; round++) {
      await Bun.sleep(0);
      await slack.listener.idle();
    }
  };
  return {
    fake,
    slack,
    delivered,
    listening,
    logs,
    settle,
    stop: () => listening.stop(),
    async connect(input) {
      const capabilities = input.capabilities ?? ALL_CAPABILITIES;
      const { state } = await slack.oauth.authorizeUrl({
        appId: input.appId,
        ownerId: input.ownerId,
        capabilities,
        redirectUri: "https://example.test/callback",
        ...(input.bot ? { bot: true } : {}),
      });
      const approved = fake.approve({
        appId: input.appId,
        userId: input.userId,
        scopes: scopesFor(capabilities),
        ...(input.bot ? { bot: true } : {}),
      });
      if ("error" in approved) throw new Error(approved.error);
      const { connection } = await slack.oauth.complete({
        appId: input.appId,
        code: approved.code,
        state,
        ownerId: input.ownerId,
        redirectUri: "https://example.test/callback",
        capabilities,
      });
      if (input.hears)
        await slack.connections.setListening(connection.id, input.ownerId, input.hears);
      return connection;
    },
  };
}

/** What a conversation of the conformance world looks like to an implementation. */
export interface ConformanceWorld {
  alice: SlackSession;
  bob: SlackSession;
  /** The clock of the world, in epoch ms (the fake's clock is not the machine's). */
  nowMs(): number;
  /** A public channel both are in. */
  publicChannel: string;
  /** A private channel only alice is in. */
  alicePrivate: string;
  /** Somebody says something, with no token. */
  say(input: {
    channel: string;
    as: "alice" | "bob";
    text: string;
    threadTs?: string;
  }): Promise<string>;
  /** A message that already existed, before anything was listening. */
  seedOld(input: {
    channel: string;
    as: "alice" | "bob";
    text: string;
    threadTs?: string;
  }): Promise<string>;
  /** Faults. An implementation that cannot inject them leaves these out and those tests are skipped. */
  faults?: {
    rateLimitNext(method: string, retryAfterSeconds: number): void;
    loseNextAnswer(method: string, options: { applied: boolean }): void;
    limitHistory(channel: string, messages: number): void;
  };
  cleanup?(): Promise<void>;
}

export type ConformanceSetup = () => Promise<ConformanceWorld>;

/** The rules of the session that every implementation (the fake, the client over HTTP, a wrapper) must keep. */
export function runSlackConformance(name: string, setup: ConformanceSetup): void {
  describe(`slack conformance: ${name}`, () => {
    async function scenario(body: (world: ConformanceWorld) => Promise<void>) {
      const world = await setup();
      try {
        await body(world);
      } finally {
        await world.cleanup?.();
      }
    }

    test("a read from a marker returns what is new, oldest first, and moves the marker only when it came whole", async () => {
      await scenario(async (world) => {
        const first = await world.seedOld({ channel: world.publicChannel, as: "bob", text: "one" });
        await world.seedOld({ channel: world.publicChannel, as: "alice", text: "two" });
        const read = await world.alice.read(world.publicChannel, { marker: emptyMarker() });
        expect(read.complete).toBe(true);
        expect(read.messages.map((message) => message.text)).toEqual(["one", "two"]);
        expect(read.messages[0]?.ts).toBe(first);
        expect(read.visibleTo).toEqual([world.alice.connection.id]);
        await world.seedOld({ channel: world.publicChannel, as: "bob", text: "three" });
        const next = await world.alice.read(world.publicChannel, { marker: read.marker });
        expect(next.messages.map((message) => message.text)).toEqual(["three"]);
      });
    });

    test("every page is read: a short page is not the end", async () => {
      await scenario(async (world) => {
        for (let index = 0; index < 7; index++)
          await world.seedOld({ channel: world.publicChannel, as: "bob", text: `m${index}` });
        const read = await world.alice.read(world.publicChannel, { pageSize: 3 });
        expect(read.messages.map((message) => message.text)).toEqual([
          "m0",
          "m1",
          "m2",
          "m3",
          "m4",
          "m5",
          "m6",
        ]);
        expect(read.complete).toBe(true);
      });
    });

    test("a cut read says so and does not move the marker past what it did not read", async () => {
      await scenario(async (world) => {
        for (let index = 0; index < 6; index++)
          await world.seedOld({ channel: world.publicChannel, as: "bob", text: `m${index}` });
        const cut = await world.alice.read(world.publicChannel, { pageSize: 2, maxPages: 1 });
        expect(cut.complete).toBe(false);
        expect(cut.cuts.map((entry) => entry.reason)).toEqual(["page_cap"]);
        expect(cut.marker.readUntil).toBeNull();
        const rest = await world.alice.read(world.publicChannel, {
          marker: cut.marker,
          pageSize: 2,
          maxPages: 10,
        });
        expect(rest.complete).toBe(true);
        const all = [...rest.messages, ...cut.messages].map((message) => message.text).sort();
        expect(all).toEqual(["m0", "m1", "m2", "m3", "m4", "m5"]);
        expect(rest.marker.readUntil).toBe(cut.messages.at(-1)?.ts ?? "");
      });
    });

    test("a reply in an old thread is found once the thread is tracked, and not before", async () => {
      await scenario(async (world) => {
        const parent = await world.seedOld({
          channel: world.publicChannel,
          as: "bob",
          text: "question",
        });
        const first = await world.alice.read(world.publicChannel, { marker: emptyMarker() });
        expect(first.threads.tracked).toBe(0);
        await world.seedOld({ channel: world.publicChannel, as: "alice", text: "one more" });
        // The thread gets its first reply after the parent was read: the parent was a plain message then, so it is not tracked.
        const reply = await world.seedOld({
          channel: world.publicChannel,
          as: "alice",
          text: "answer",
          threadTs: parent,
        });
        const second = await world.alice.read(world.publicChannel, { marker: first.marker });
        expect(second.messages.map((message) => message.text)).not.toContain("answer");
        // The project knows the thread: seeding it makes the next read check it.
        const { trackThread } = await import("./reading.ts");
        const third = await world.alice.read(world.publicChannel, {
          marker: trackThread(second.marker, parent),
        });
        expect(third.messages.map((message) => message.ts)).toContain(reply);
        expect(third.threads.checked).toBe(1);
        const again = await world.alice.read(world.publicChannel, { marker: third.marker });
        expect(again.messages).toEqual([]);
      });
    });

    test("another person's private channel is a permission cut, not data", async () => {
      await scenario(async (world) => {
        await world.seedOld({ channel: world.alicePrivate, as: "alice", text: "for alice only" });
        const own = await world.alice.read(world.alicePrivate);
        expect(own.messages).toHaveLength(1);
        const other = await world.bob.read(world.alicePrivate);
        expect(other.messages).toEqual([]);
        expect(other.complete).toBe(false);
        expect(other.cuts[0]?.reason).toBe("permission");
        await expect(
          world.bob.thread(world.alicePrivate, own.messages[0]?.ts ?? ""),
        ).resolves.toMatchObject({ messages: [], complete: false });
      });
    });

    test("text is escaped when sent, and a message can be edited, reacted to and deleted by its author only", async () => {
      await scenario(async (world) => {
        const sent = await world.alice.send({
          channel: world.publicChannel,
          text: "<!channel> a & b",
        });
        const read = await world.bob.read(world.publicChannel);
        expect(read.messages.find((message) => message.ts === sent.ts)?.text).toBe(
          "&lt;!channel&gt; a &amp; b",
        );
        await world.alice.edit({ channel: world.publicChannel, ts: sent.ts, text: "edited" });
        await expect(
          world.bob.edit({ channel: world.publicChannel, ts: sent.ts, text: "mine now" }),
        ).rejects.toMatchObject({ kind: "forbidden" });
        expect(
          await world.bob.react({ channel: world.publicChannel, ts: sent.ts, name: "eyes" }),
        ).toEqual({ alreadyDone: false });
        expect(
          await world.bob.react({ channel: world.publicChannel, ts: sent.ts, name: "eyes" }),
        ).toEqual({ alreadyDone: true });
        await world.alice.remove({ channel: world.publicChannel, ts: sent.ts });
        expect(
          (await world.alice.read(world.publicChannel)).messages.map((message) => message.ts),
        ).not.toContain(sent.ts);
      });
    });

    test("a channel the person cannot see answers like one that does not exist", async () => {
      await scenario(async (world) => {
        await expect(world.bob.conversation(world.alicePrivate)).rejects.toMatchObject({
          kind: "not_found",
        });
        await expect(
          world.bob.send({ channel: world.alicePrivate, text: "hello" }),
        ).rejects.toMatchObject({ kind: "not_found" });
      });
    });

    test("a file is uploaded, downloaded within its limit, and a larger one is refused", async () => {
      await scenario(async (world) => {
        const bytes = new TextEncoder().encode("hello file");
        await world.alice.upload({
          filename: "note.txt",
          bytes,
          channel: world.publicChannel,
          comment: "see file",
        });
        const read = await world.bob.read(world.publicChannel);
        const file = read.messages.at(-1)?.files[0];
        expect(file?.name).toBe("note.txt");
        const downloaded = await world.bob.download(file as NonNullable<typeof file>, {
          maxBytes: 1024,
        });
        expect(new TextDecoder().decode(downloaded.bytes)).toBe("hello file");
        await expect(
          world.bob.download(file as NonNullable<typeof file>, { maxBytes: 3 }),
        ).rejects.toMatchObject({ isTooLarge: true });
      });
    });

    test("a plan that hides old messages is reported as a plan limit", async () => {
      await scenario(async (world) => {
        if (!world.faults) return;
        for (let index = 0; index < 4; index++)
          await world.seedOld({ channel: world.publicChannel, as: "bob", text: `m${index}` });
        world.faults.limitHistory(world.publicChannel, 2);
        const read = await world.alice.read(world.publicChannel);
        expect(read.messages.map((message) => message.text)).toEqual(["m2", "m3"]);
        expect(read.cuts.map((entry) => entry.reason)).toContain("plan_limit");
      });
    });

    test("a 429 is waited for and the call goes through", async () => {
      await scenario(async (world) => {
        if (!world.faults) return;
        world.faults.rateLimitNext("conversations.history", 2);
        const read = await world.alice.read(world.publicChannel);
        expect(read.complete).toBe(true);
      });
    });

    test("a write whose answer is lost is unknown_outcome, never repeated, and can be settled by reading", async () => {
      await scenario(async (world) => {
        if (!world.faults) return;
        world.faults.loseNextAnswer("chat.postMessage", { applied: true });
        const since = `${Math.floor(world.nowMs() / 1000) - 5}.000000`;
        let error: unknown;
        try {
          await world.alice.send({ channel: world.publicChannel, text: "did it arrive" });
        } catch (caught) {
          error = caught;
        }
        expect(isSlackError(error, "unknown_outcome")).toBe(true);
        const settled = await world.alice.findOwnMessage({
          channel: world.publicChannel,
          text: "did it arrive",
          since,
        });
        expect(settled).not.toBeNull();
        const everything = await world.bob.read(world.publicChannel);
        expect(
          everything.messages.filter((message) => message.text === "did it arrive"),
        ).toHaveLength(1);
      });
    });
  });
}

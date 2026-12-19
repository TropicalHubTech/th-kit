// What a test of code built on this kit needs: the fake Slack and a world with two workspaces and the people in them. No call leaves
// the process, and nothing here needs a runtime beyond what the kit itself needs (it loads in Bun and in Node). The conformance
// suites are in `./conformance`, which needs the test runner of Bun.
import {
  createSlack,
  type ListenOptions,
  type Listening,
  type Slack,
  type SlackOptions,
} from "./client.ts";
import { createFakeSlack, type FakeSlack, type FakeSlackOptions } from "./fake.ts";
import type { DeliveredMessage } from "./listener.ts";
import { createMemoryConnectionStore, createMemoryStateStore } from "./memory.ts";
import type { SlackCapability } from "./scopes.ts";
import { scopesFor } from "./scopes.ts";
import type { ConversationKind, ListeningSpec, SlackConnection } from "./types.ts";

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
    /** Default: every kind, every channel. */
    hears?: ListeningSpec;
  }): Promise<SlackConnection>;
  /** Lets everything in flight finish. */
  settle(): Promise<void>;
  stop(): Promise<{ unfinished: number }>;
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
    /** More options of the fake Slack itself (continuation style of the lists, clock skew, and so on). */
    fakeOptions?: Partial<FakeSlackOptions>;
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
    ...options.fakeOptions,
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
    // A fake socket that came back is stable at once: the gap of a drop is reported when it is back, not ten seconds later.
    stableAfterMs: 0,
    ...options.listen,
  });

  const settle = async () => {
    for (let round = 0; round < 3; round++) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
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
      });
      const approved = fake.approve({
        appId: input.appId,
        userId: input.userId,
        scopes: scopesFor(capabilities),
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
      // A new connection hears everything unless told otherwise; connecting again keeps what the person had chosen.
      if (!input.hears && connection.listening.kinds.length > 0) return connection;
      const { connection: listening } = await slack.connections.setListening(
        connection.id,
        input.ownerId,
        input.hears ?? {
          kinds: ["public_channel", "private_channel", "im", "mpim"] as ConversationKind[],
        },
      );
      return listening;
    },
  };
}

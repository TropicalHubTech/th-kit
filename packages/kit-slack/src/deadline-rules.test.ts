// Whatever the project provides answers within one deadline, set where the kit receives it: a store, a journal, a secret that never
// answers freezes nothing, the message that met it is told (or left unacknowledged, so Slack sends it again), nothing is repeated
// blindly, and the kit works again once the project's side is back. The methods tested are the ones the interfaces name: a method
// added to an interface does not compile until it is classified in `deadline.ts`, and does not pass until the workload reaches it.
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { getEventListeners } from "node:events";
import {
  bounded,
  DEDUPE_METHODS,
  JOURNAL_METHODS,
  STATES_METHODS,
  STORE_METHODS,
  type Access,
  within,
} from "./deadline.ts";
import { isSlackError } from "./errors.ts";
import {
  createMemoryDedupe,
  type DedupeStore,
  type DeliveredMessage,
  type Undelivered,
} from "./listener.ts";
import {
  createMemoryConnectionStore,
  createMemoryJournal,
  createMemoryStateStore,
} from "./memory.ts";
import { createTestWorld, type FakeSlack } from "./testing.ts";
import { createTransport } from "./transport.ts";
import type { DeliveryJournal, SlackAppConfig } from "./types.ts";

const tick = (ms = 0) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const everything = { kinds: ["public_channel", "private_channel", "im", "mpim"] } as const;
const never = () => new Promise<never>(() => undefined);

async function until(condition: () => boolean, ms = 4000) {
  const end = Date.now() + ms;
  while (!condition() && Date.now() < end) await tick(2);
}

/** True when the work ended, one way or the other, in time. */
const ends = (work: Promise<unknown>, ms = 3000) =>
  Promise.race([
    work.then(
      () => true,
      () => true,
    ),
    tick(ms).then(() => false),
  ]);

const rejections: unknown[] = [];
const onRejection = (reason: unknown) => void rejections.push(reason);
beforeEach(() => {
  rejections.length = 0;
  process.on("unhandledRejection", onRejection);
});
afterEach(() => void process.off("unhandledRejection", onRejection));

/** The names of the secrets an app may give as functions: a new one must be classified here. */
type SecretField = {
  [K in keyof SlackAppConfig]-?: Extract<SlackAppConfig[K], () => unknown> extends never
    ? never
    : K;
}[keyof SlackAppConfig];
const SECRETS: Record<SecretField, true> = {
  clientSecret: true,
  appToken: true,
  signingSecret: true,
};

describe("a call that ran out of time", () => {
  test("a write is unknown_outcome and a read is unavailable, and what answers late is swallowed", async () => {
    const lateStore = Object.fromEntries(
      Object.keys(STORE_METHODS).map((name, index) => [
        name,
        // Half of them answer late, half fail late: neither may escape as an unhandled rejection.
        () =>
          new Promise((resolve, reject) =>
            setTimeout(index % 2 === 0 ? resolve : () => reject(new Error("late")), 40),
          ),
      ]),
    ) as unknown as ReturnType<typeof createMemoryConnectionStore>;
    const wrapped = bounded(lateStore, STORE_METHODS, 10, "store");
    for (const [name, access] of Object.entries<Access>(STORE_METHODS)) {
      const error = await (wrapped as unknown as Record<string, () => Promise<unknown>>)[
        name
      ]!().catch((caught: unknown) => caught);
      expect(isSlackError(error, access === "write" ? "unknown_outcome" : "unavailable")).toBe(
        true,
      );
    }
    await tick(120);
    expect(rejections).toEqual([]);
  });

  test("a fetch that ignores its abort signal is cut: a read is unavailable, a write unknown_outcome", async () => {
    let fake: FakeSlack | undefined;
    let hang = false;
    const world = await createTestWorld({
      onFake: (created) => void (fake = created),
      slackOptions: {
        timeoutMs: 30,
        fetch: (url, init) => (hang ? never() : (fake as FakeSlack).fetch(url, init)),
      },
    });
    const alice = await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "owner-alice",
      hears: everything,
    });
    const session = await world.slack.session(alice.id, "owner-alice");
    hang = true;
    const read = await session.person("UBOB").catch((caught: unknown) => caught);
    const write = await session
      .send({ channel: "CGEN1", text: "hello" })
      .catch((caught: unknown) => caught);
    expect(isSlackError(read, "unavailable")).toBe(true);
    expect(isSlackError(write, "unknown_outcome")).toBe(true);
    await world.stop();
  });

  test("a claim that may have been taken is given back", async () => {
    const released: string[] = [];
    const inner = createMemoryDedupe();
    const dedupe: DedupeStore = {
      claim: () => never(),
      release: async (key) => void released.push(key),
    };
    const world = await createTestWorld({
      slackOptions: { projectTimeoutMs: 20 },
      listen: { dedupe, maintainEveryMs: 0 },
    });
    await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "owner-alice",
      hears: everything,
    });
    world.fake.say({ channel: "CGEN1", user: "UCAROL", text: "claim in doubt" });
    await until(() => released.length >= 1);
    expect(released.length).toBeGreaterThanOrEqual(1);
    expect(await inner.claim("unused")).toBe(true);
    await world.stop();
  });

  test("a store that cannot write the status does not hide why the call failed", async () => {
    const inner = createMemoryConnectionStore();
    let frozen = false;
    const world = await createTestWorld({
      slackOptions: {
        projectTimeoutMs: 20,
        store: {
          ...inner,
          put: (connection, expected) => (frozen ? never() : inner.put(connection, expected)),
        },
      },
    });
    const alice = await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "owner-alice",
      hears: everything,
    });
    const session = await world.slack.session(alice.id, "owner-alice");
    frozen = true;
    world.fake.failNext({ method: "chat.postMessage", error: "invalid_auth" });
    const error = await session
      .send({ channel: "CGEN1", text: "hello" })
      .catch((caught: unknown) => caught);
    expect(isSlackError(error, "auth")).toBe(true);
    await world.stop();
  });
});

describe("whatever the project provides, when it never answers", () => {
  const hung = new Set<string>();
  const reached = new Set<string>();

  /** The object of the project with every method of its interface (from the record that classifies them) able to hang. */
  function hangable<T extends object>(
    inner: T,
    label: string,
    methods: Record<keyof T & string, Access>,
  ): T {
    const real = inner as Record<string, (...args: unknown[]) => unknown>;
    return Object.fromEntries(
      Object.keys(methods).map((name) => [
        name,
        (...args: unknown[]) => {
          if (!hung.has(`${label}.${name}`))
            return (real[name] as (...args: unknown[]) => unknown)(...args);
          reached.add(`${label}.${name}`);
          return never();
        },
      ]),
    ) as T;
  }

  const secret = (name: SecretField, value: string) => () => {
    if (!hung.has(name)) return value;
    reached.add(name);
    return never();
  };

  const targets: string[] = [
    ...Object.keys(STORE_METHODS).map((name) => `store.${name}`),
    ...Object.keys(JOURNAL_METHODS).map((name) => `journal.${name}`),
    ...Object.keys(STATES_METHODS).map((name) => `states.${name}`),
    ...Object.keys(DEDUPE_METHODS).map((name) => `dedupe.${name}`),
    ...Object.keys(SECRETS),
  ];

  test.each(targets)(
    "%s: nothing stays stuck, what was in hand is told, and it works again",
    async (target) => {
      hung.clear();
      reached.clear();
      const undelivered: Undelivered[] = [];
      const failed: string[] = [];
      const lost: string[] = [];
      const delivered: DeliveredMessage[] = [];
      let gate: () => void = () => undefined;
      const slow = new Promise<void>((resolve) => (gate = resolve));
      const world = await createTestWorld({
        rotation: true,
        slackOptions: {
          projectTimeoutMs: 20,
          refreshWaitMs: 50,
          store: hangable(createMemoryConnectionStore(), "store", STORE_METHODS),
          states: hangable(createMemoryStateStore(), "states", STATES_METHODS),
          journal: hangable<DeliveryJournal>(createMemoryJournal(), "journal", JOURNAL_METHODS),
          apps: [
            {
              appId: "A1",
              teamId: "T1",
              clientId: "cid1",
              clientSecret: secret("clientSecret", "secret1"),
              appToken: secret("appToken", "xapp-1"),
              signingSecret: secret("signingSecret", "signing"),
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
        listen: {
          concurrency: 2,
          maintainEveryMs: 25,
          deliveryAttempts: 1,
          dedupe: hangable(createMemoryDedupe(), "dedupe", DEDUPE_METHODS),
          onMessage: async (message) => {
            delivered.push(message);
            if (message.message?.text === "fail") throw new Error("the handler fails");
            if (message.message?.text === "slow") await slow;
          },
          onDeliveryFailed: (id) => void failed.push(id),
          onUndelivered: (item) => void undelivered.push(item),
          onConnectionLost: (connection) => void lost.push(connection.id),
        },
      });
      await world.connect({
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
      // Every envelope the kit takes is counted, so that "the message was dealt with" is a fact and not a guess about timing.
      let started = 0;
      let finished = 0;
      const listener = world.slack.listener;
      const accept = listener.accept.bind(listener);
      listener.accept = async (appId, payload) => {
        started += 1;
        try {
          return await accept(appId, payload);
        } finally {
          finished += 1;
        }
      };
      const signals = () =>
        delivered.length + undelivered.length + failed.length + world.fake.unacked().length;
      const accepted = (before: number) => until(() => started > before && finished === started);
      const dealtWith = async (before: number) => {
        await accepted(before);
        await listener.idle();
      };

      // The tokens of both people are due for a refresh: the secret and the saving of what Slack rotated are reached.

      world.fake.advance(13 * 3_600_000);

      hung.add(target);
      const stuck: string[] = [];

      // Messages: each ends delivered, told, or not acknowledged (Slack sends it again). None ends in silence.
      for (const [channel, text] of [
        ["GPRIV1", "private one"],
        ["GPRIV1", "private two"],
        ["CGEN1", "fail"],
      ] as const) {
        const before = signals();
        const seen = started;
        world.fake.say({ channel, user: "UCAROL", text });
        await dealtWith(seen);
        if (signals() <= before) stuck.push(`silent: ${text}`);
      }
      // A handler in hand while the upkeep runs: its lease is renewed.
      const seen = started;
      world.fake.say({ channel: "CGEN1", user: "UCAROL", text: "slow" });
      await accepted(seen);
      await tick(70);
      gate();

      const owner = "owner-alice";
      const steps: [string, () => Promise<unknown>][] = [
        ["session", async () => (await world.slack.sessionFor(owner)).members("GPRIV1")],
        ["connections", () => world.slack.connections.listByOwner(owner)],
        ["recheck", () => world.slack.recheckAudience({ appId: "A1", channelId: "CGEN1" })],
        [
          "connect",
          () =>
            world.connect({
              appId: "A1",
              userId: "UBOB",
              ownerId: "owner-bob",
              hears: { kinds: [] },
            }),
        ],
        ["disconnect", () => world.slack.oauth.disconnect("A1:T1:UBOB", "owner-bob")],
        [
          "verify",
          () => world.slack.verifyRequest("A1", { body: "{}", timestamp: "1", signature: "v0=00" }),
        ],
        [
          "listen again",
          async () =>
            (
              await world.slack.listen({
                onMessage: async () => undefined,
                createSocket: (url) => world.fake.createSocket(url),
              })
            ).stop({ timeoutMs: 200 }),
        ],
      ];
      world.fake.dropConnections("A1");
      for (const [name, run] of steps) {
        if (!(await ends(run()))) stuck.push(name);
      }
      expect(stuck).toEqual([]);
      expect(reached.has(target)).toBe(true);

      // The stop finishes, and nothing stays in hand.
      const stopped = await ends(world.stop(), 4000);
      expect(stopped).toBe(true);

      hung.clear();
      if (target === "store.saveCredentials") {
        // Slack rotated the tokens and they could not be saved: they are gone, so the person is told to connect again (it does not
        // come back by itself).
        expect(lost.length).toBeGreaterThan(0);
        expect(rejections).toEqual([]);
        return;
      }
      // Once the project's side is back the kit works again, with a new listening on the same world.
      expect(lost).toEqual([]);
      const again = await world.slack.listen({
        createSocket: (url) => world.fake.createSocket(url),
        stableAfterMs: 0,
        random: () => 0,
        maintainEveryMs: 0,
        onMessage: async (message) => void world.delivered.push(message),
      });
      await tick(20);
      const count = world.delivered.length;
      world.fake.say({ channel: "CGEN1", user: "UCAROL", text: "back" });
      await until(() => world.delivered.some((item) => item.message?.text === "back"), 6000);
      expect(world.delivered.length).toBeGreaterThan(count);
      await again.stop({ timeoutMs: 500 });
      expect(rejections).toEqual([]);
    },
  );
});

describe("the deadline covers the whole exchange and holds nothing after it", () => {
  test.each([
    ["read", "unavailable"],
    ["write", "unknown_outcome"],
  ] as const)("a %s whose body never ends fails as %s at the deadline", async (access, kind) => {
    const transport = createTransport({
      fetch: async () => new Response(new ReadableStream({ start() {} }), { status: 200 }),
      timeoutMs: 100,
      maxAttempts: 1,
    });
    const outcome = await Promise.race([
      transport.call({ method: "chat.postMessage", token: "x", access, limiterKey: "k" }).then(
        () => null,
        (error: unknown) => error,
      ),
      tick(3000).then(() => "hung"),
    ]);
    expect(outcome).not.toBe("hung");
    expect(isSlackError(outcome, kind)).toBe(true);
  });

  test("a signal holds no listener of a deadline whose work has ended", async () => {
    const stop = new AbortController();
    for (let call = 0; call < 50; call++)
      await within(async () => call, 1000, "work", "unavailable", stop.signal);
    await within(
      () => Promise.reject(new Error("failed")),
      1000,
      "work",
      "unavailable",
      stop.signal,
    ).catch(() => undefined);
    expect(getEventListeners(stop.signal, "abort")).toHaveLength(0);
  });
});

describe("an upload has its own deadline", () => {
  test("a slow upload that is within its own limit is not cut at the deadline of a call", async () => {
    let fake: FakeSlack | undefined;
    const world = await createTestWorld({
      onFake: (created) => void (fake = created),
      slackOptions: {
        timeoutMs: 150,
        fetch: async (url, init) => {
          if (url.includes("files.slack.com/upload")) await tick(300);
          return (fake as FakeSlack).fetch(url, init);
        },
      },
    });
    const alice = await world.connect({ appId: "A1", userId: "UALICE", ownerId: "alice" });
    const session = await world.slack.session(alice.id, "alice");
    const uploaded = await session.upload({
      filename: "a.txt",
      bytes: new Uint8Array([1, 2, 3]),
      channel: "GPRIV1",
    });
    expect(uploaded.fileId).toBeString();
    await world.stop();
  });
});

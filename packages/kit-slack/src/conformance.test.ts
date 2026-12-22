import { afterAll } from "bun:test";
import { runSlackConformance, type ConformanceWorld } from "./conformance.ts";
import { createTestWorld, type FakeSlack, type TestWorld } from "./testing.ts";

const users = { alice: "UALICE", bob: "UBOB" } as const;

async function conformanceWorld(world: TestWorld): Promise<ConformanceWorld> {
  await world.connect({ appId: "A1", userId: "UALICE", ownerId: "owner-alice" });
  await world.connect({ appId: "A1", userId: "UBOB", ownerId: "owner-bob" });
  return {
    alice: await world.slack.sessionFor("owner-alice"),
    bob: await world.slack.sessionFor("owner-bob"),
    nowMs: () => world.fake.now(),
    publicChannel: "CGEN1",
    // Alice and carol are in GPRIV1; bob is not.
    alicePrivate: "GPRIV1",
    say: async (input) =>
      world.fake.say({
        channel: input.channel,
        user: users[input.as],
        text: input.text,
        ...(input.threadTs ? { threadTs: input.threadTs } : {}),
      }),
    seedOld: async (input) =>
      world.fake.backdate({
        channel: input.channel,
        user: users[input.as],
        text: input.text,
        ...(input.threadTs ? { threadTs: input.threadTs } : {}),
      }),
    faults: {
      rateLimitNext: (method, retryAfterSeconds) =>
        world.fake.failNext({ method, status: 429, retryAfterSeconds }),
      loseNextAnswer: (method, options) =>
        world.fake.failNext({ method, network: true, applied: options.applied }),
      limitHistory: (channel, messages) => world.fake.limitHistory(channel, messages),
    },
    cleanup: async () => void (await world.stop()),
  };
}

runSlackConformance("fake", async () => conformanceWorld(await createTestWorld()));

// The same client over real HTTP: headers, query strings, form bodies and status codes on a socket.
let current: FakeSlack | null = null;
const server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  async fetch(request) {
    const body = await request.arrayBuffer();
    try {
      return await (current as FakeSlack).fetch(request.url, {
        method: request.method,
        headers: request.headers,
        ...(body.byteLength > 0 ? { body: new TextDecoder().decode(body) } : {}),
      });
    } catch {
      // The fake dropped the connection (a lost answer): over HTTP that is a bare server failure.
      return new Response(null, { status: 502 });
    }
  },
});
afterAll(() => server.stop(true));

runSlackConformance("client over HTTP", async () => {
  const base = `http://127.0.0.1:${server.port}/api`;
  const world = await createTestWorld({
    onFake: (fake) => {
      current = fake;
    },
    slackOptions: {
      baseUrl: base,
      // Only the Web API goes over the socket; the file host stays in memory (it is a different host in Slack too).
      fetch: (url, init) =>
        url.startsWith(base) ? fetch(url, init) : (current as FakeSlack).fetch(url, init),
    },
  });
  return conformanceWorld(world);
});

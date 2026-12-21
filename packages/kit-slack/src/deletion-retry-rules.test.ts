// A deletion that cannot be placed because Slack did not answer is asked again with waiting, and only for that reason; a stop ends the
// waiting.
import { describe, expect, test } from "bun:test";
import { createSlack } from "./client.ts";
import { createMemoryConnectionStore, createMemoryStateStore } from "./memory.ts";
import { createFakeSlack, createTestWorld } from "./testing.ts";
import { scopesFor } from "./scopes.ts";

const tick = (ms = 0) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const everything = { kinds: ["public_channel", "private_channel", "im", "mpim"] } as const;

describe("a deletion that cannot be placed", () => {
  test("is not asked again when Slack said the person is not in the conversation", async () => {
    const world = await createTestWorld({ listen: { maintainEveryMs: 0 } });
    const alice = await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "o-a",
      hears: { kinds: ["public_channel"] },
    });
    await world.connect({
      appId: "A1",
      userId: "UBOB",
      ownerId: "o-b",
      hears: { kinds: ["private_channel"] },
    });
    const session = await world.slack.session(alice.id, "o-a");
    const sent = await session.send({ channel: "GPRIV1", text: "secret" });
    await world.settle();
    const before = world.fake.calls().length;
    await session.remove({ channel: "GPRIV1", ts: sent.ts });
    await world.settle();
    const asked = world.fake
      .calls()
      .slice(before)
      .filter((call) => call.method === "conversations.members" && call.as === "user:UBOB");
    expect(asked).toHaveLength(1);
    await world.stop();
  });

  test("stops waiting when the listening stops", async () => {
    // A transport with its own sleep (no injected one): the waits are real, so a stop is what ends them.
    const fake = createFakeSlack({
      apps: [
        {
          appId: "A1",
          teamId: "T1",
          clientId: "cid1",
          clientSecret: "secret1",
          appToken: "xapp-1",
        },
      ],
    });
    for (const id of ["UALICE", "UCAROL"]) fake.addUser({ id, teamId: "T1", name: id.slice(1) });
    fake.addConversation({
      id: "GPRIV1",
      teamId: "T1",
      kind: "private_channel",
      name: "secret",
      members: ["UALICE", "UCAROL"],
    });
    const store = createMemoryConnectionStore();
    const slack = createSlack({
      apps: [
        {
          appId: "A1",
          teamId: "T1",
          clientId: "cid1",
          clientSecret: "secret1",
          appToken: "xapp-1",
        },
      ],
      store,
      states: createMemoryStateStore(),
      fetch: fake.fetch,
      now: fake.now,
      maxAttempts: 1,
    });
    const capabilities = ["private_channels", "send"] as const;
    const { state } = await slack.oauth.authorizeUrl({
      appId: "A1",
      ownerId: "o-a",
      capabilities,
      redirectUri: "https://example.test/callback",
    });
    const approved = fake.approve({
      appId: "A1",
      userId: "UALICE",
      scopes: scopesFor(capabilities),
    });
    if ("error" in approved) throw new Error(approved.error);
    const { connection } = await slack.oauth.complete({
      appId: "A1",
      code: approved.code,
      state,
      ownerId: "o-a",
      redirectUri: "https://example.test/callback",
      capabilities,
    });
    await slack.connections.setListening(connection.id, "o-a", everything);
    const listening = await slack.listen({
      onMessage: async () => undefined,
      createSocket: (url) => fake.createSocket(url),
      random: () => 0,
      stableAfterMs: 0,
      maintainEveryMs: 0,
      deliveryAttempts: 6,
    });
    const session = await slack.session(connection.id, "o-a");
    const sent = await session.send({ channel: "GPRIV1", text: "secret" });
    await tick(30);
    const members = () => fake.calls().filter((call) => call.method === "conversations.members");
    fake.failNext({ method: "conversations.members", status: 500, times: 1000 });
    const before = members().length;
    await session.remove({ channel: "GPRIV1", ts: sent.ts });
    await tick(40);
    expect(members().length).toBeGreaterThan(before);
    await listening.stop({ timeoutMs: 20 });
    // What was left of the retries (100, 200, 400 ... milliseconds each) ends at the stop instead of being waited for.
    const outcome = await Promise.race([
      slack.listener.idle().then(() => "idle"),
      tick(1000).then(() => "still waiting"),
    ]);
    expect(outcome).toBe("idle");
  });
});

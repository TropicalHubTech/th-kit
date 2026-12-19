// `bun run bench:slack`: what kit-slack costs around Slack, on the in-memory fake (no network: the fake answers at once, so these
// are the kit's own cost, not Slack's latency). Calls to Slack per message are exact counts; the rate is the median of the runs.
// Writes the `slack` section of docs/bench-latest.json.
import { createTestWorld } from "../../packages/kit-slack/src/testing.ts";
import { cleanRun, medianTree, mergeBenchResults, qualityLog, REPEATS, round } from "./lib.ts";

const PEOPLE = 31;
const MESSAGES = Number(Bun.env.BENCH_SMOKE ? 20 : 300);
const LISTED = 999; // plus the one channel the world has: 1,000 conversations
const everything = { kinds: ["public_channel", "private_channel", "im", "mpim"] } as const;

/** `PEOPLE` connected people who all listen, all in two private channels. */
async function crowd() {
  const world = await createTestWorld({ listen: { maintainEveryMs: 0 } });
  const ids: string[] = [];
  for (let index = 0; index < PEOPLE; index++) {
    const id = `UP${String(index).padStart(2, "0")}`;
    world.fake.addUser({ id, teamId: "T1", name: id.toLowerCase() });
    world.fake.join("GPRIV1", id);
    ids.push(id);
  }
  world.fake.addConversation({
    id: "GPRIV9",
    teamId: "T1",
    kind: "private_channel",
    name: "second",
    members: [...ids, "UCAROL"],
  });
  for (const id of ids)
    await world.connect({ appId: "A1", userId: id, ownerId: `owner-${id}`, hears: everything });
  return world;
}

const countOf = (calls: { method: string }[], method: string) =>
  calls.filter((call) => call.method === method).length;

async function measure() {
  const world = await crowd();
  const channels = ["GPRIV1", "GPRIV9"];
  // One message in a private channel: the calls Slack is asked for, counted.
  const before = world.fake.calls().length;
  world.fake.say({ channel: "GPRIV1", user: "UCAROL", text: "one" });
  await world.settle();
  const calls = world.fake.calls().slice(before);
  // Waits for each delivery with `setImmediate`, not the world's `settle` (timers of a millisecond each would be the number).
  const started = performance.now();
  for (let index = 0; index < MESSAGES; index++) {
    const expected = world.delivered.length + 1;
    world.fake.say({ channel: channels[index % 2] as string, user: "UCAROL", text: `m${index}` });
    const deadline = Date.now() + 5_000;
    while (world.delivered.length < expected) {
      if (Date.now() > deadline) throw new Error("a message was never delivered");
      await new Promise((resolve) => setImmediate(resolve));
    }
  }
  const seconds = (performance.now() - started) / 1000;
  const delivered = world.delivered.length;
  await world.stop();

  // The listing of the conversations of one person: pages of 200 (Slack recommends no more).
  const listing = await createTestWorld();
  for (let index = 0; index < LISTED; index++)
    listing.fake.addConversation({
      id: `C${String(index).padStart(5, "0")}`,
      teamId: "T1",
      kind: "public_channel",
      name: `c${index}`,
      members: ["UALICE"],
    });
  const alice = await listing.connect({ appId: "A1", userId: "UALICE", ownerId: "owner-alice" });
  const session = await listing.slack.session(alice.id, "owner-alice");
  const listStart = performance.now();
  const page = await session.conversations({ types: ["public_channel"], maxPages: 50 });
  const listMillis = performance.now() - listStart;
  const listCalls = countOf(listing.fake.calls(), "conversations.list");
  await listing.stop();

  return {
    people: PEOPLE,
    privateChannels: 2,
    callsPerPrivateMessage: {
      conversationsMembers: countOf(calls, "conversations.members"),
      conversationsInfo: countOf(calls, "conversations.info"),
      authorizationsList: countOf(calls, "apps.event.authorizations.list"),
      total: calls.length,
    },
    messages: MESSAGES,
    deliveries: delivered,
    messagesPerSecond: round(MESSAGES / seconds, 0),
    microsPerMessage: round((seconds * 1e6) / MESSAGES, 0),
    listing: {
      conversations: page.items.length,
      pageSize: 200,
      slackCalls: listCalls,
      millis: round(listMillis, 1),
    },
  };
}

const runs = [];
for (let run = 0; run < REPEATS; run++) runs.push(await cleanRun("slack", measure));
const results = medianTree(runs);
console.log(JSON.stringify(results, null, 2));
mergeBenchResults({ slack: { ...results, quality: qualityLog } });

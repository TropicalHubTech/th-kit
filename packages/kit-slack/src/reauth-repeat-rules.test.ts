// A connection whose token stopped working is told to the project until it takes the news, told again when it stops again after it
// was lifted, and a mark made by another process is told as well.
import { describe, expect, test } from "bun:test";
import { createMemoryConnectionStore } from "./memory.ts";
import { patchConnection } from "./patch.ts";
import { createTestWorld } from "./testing.ts";

const tick = (ms = 0) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const everything = { kinds: ["public_channel", "private_channel", "im", "mpim"] } as const;

async function until(condition: () => boolean, ms = 4000) {
  const end = Date.now() + ms;
  while (!condition() && Date.now() < end) await tick(2);
}

async function worldOf() {
  const store = createMemoryConnectionStore();
  const lost: string[] = [];
  const world = await createTestWorld({
    slackOptions: { store },
    listen: {
      maintainEveryMs: 0,
      onConnectionLost: (connection) => void lost.push(connection.id),
    },
  });
  const alice = await world.connect({
    appId: "A1",
    userId: "UALICE",
    ownerId: "o",
    hears: everything,
  });
  return { world, store, lost, alice };
}

describe("a connection that needs the person again", () => {
  test("is told again when it stops again right after it was lifted", async () => {
    const { world, store, lost, alice } = await worldOf();
    const loseIt = async (text: string) => {
      world.fake.failNext({ method: "conversations.members", error: "invalid_auth", times: 1 });
      world.fake.say({ channel: "GPRIV1", user: "UCAROL", text });
      await world.settle();
    };
    await loseIt("one");
    await until(() => lost.length === 1);
    // Lifted and lost again with no upkeep in between: the second time is news.
    await patchConnection(store, alice.id, (current) => ({ ...current, status: "active" }));
    await loseIt("two");
    await until(() => lost.length === 2);
    expect(lost).toEqual([alice.id, alice.id]);
    await world.stop();
  });

  test("is told again when another process marked it again after it was lifted", async () => {
    const { world, store, lost, alice } = await worldOf();
    const mark = (status: "needs_reauth" | "active") =>
      patchConnection(store, alice.id, (current) => ({ ...current, status }));
    await mark("needs_reauth");
    await world.slack.listener.maintain();
    expect(lost).toEqual([alice.id]);
    // The project took it. The connection works again, the upkeep sees that, and it stops again somewhere else.
    await mark("active");
    await world.slack.listener.maintain();
    await mark("needs_reauth");
    await world.slack.listener.maintain();
    expect(lost).toEqual([alice.id, alice.id]);
    await world.stop();
  });
});

// Tokens Slack rotated are never lost to a store that blinks: they are used from memory and saved again until the store takes them.
import { describe, expect, test } from "bun:test";
import { createMemoryConnectionStore } from "./memory.ts";
import { createTestWorld, type FakeSlack } from "./testing.ts";

const tick = (ms = 0) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const everything = { kinds: ["public_channel", "private_channel", "im", "mpim"] } as const;

async function until(condition: () => boolean | Promise<boolean>, ms = 6000) {
  const end = Date.now() + ms;
  while (!(await condition()) && Date.now() < end) await tick(10);
}

describe("a store that is down while rotated tokens are saved", () => {
  test("the new tokens are used meanwhile and saved when the store is back", async () => {
    let fake: FakeSlack | undefined;
    const inner = createMemoryConnectionStore();
    let downUntil = 0;
    const store = {
      ...inner,
      saveCredentials: async (...args: Parameters<typeof inner.saveCredentials>) => {
        if (Date.now() < downUntil) throw new Error("store blinking");
        return inner.saveCredentials(...args);
      },
    };
    const world = await createTestWorld({
      rotation: true,
      onFake: (created) => void (fake = created),
      slackOptions: { store },
    });
    const alice = await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "oa",
      hears: everything,
    });
    const session = await world.slack.session(alice.id, "oa");
    const before = (await inner.loadCredentials(alice.id))?.version ?? 0;
    (fake as FakeSlack).advance(13 * 3600 * 1000);
    downUntil = Date.now() + 1500;
    await session.send({ channel: "CGEN1", text: "while the store is down" });
    // Still working with the tokens it holds, and nothing needs the person to connect again.
    await session.send({ channel: "CGEN1", text: "and again" });
    await until(async () => ((await inner.loadCredentials(alice.id))?.version ?? 0) > before);
    expect((await inner.loadCredentials(alice.id))?.version).toBeGreaterThan(before);
    expect((await world.slack.connections.get(alice.id, "oa")).status).toBe("active");
    await world.stop();
  });
});

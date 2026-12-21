// A gap is never lost: the project is told again until it takes it, and the time of the last frame (where the next run starts
// looking) does not move past a hole the project has not taken. Delivery is at least once.
import { describe, expect, test } from "bun:test";
import { createMemoryJournal } from "./memory.ts";
import { createTestWorld } from "./testing.ts";

const tick = (ms = 0) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function until(condition: () => boolean, ms = 4000) {
  const end = Date.now() + ms;
  while (!condition() && Date.now() < end) await tick(2);
}

async function rig(accepts: () => boolean) {
  const journal = createMemoryJournal();
  const calls: { from: number | null; to: number }[] = [];
  const world = await createTestWorld({
    slackOptions: { journal },
    listen: {
      maintainEveryMs: 0,
      baseBackoffMs: 1,
      maxBackoffMs: 4,
      onGap: async (gap) => {
        calls.push({ from: gap.from, to: gap.to });
        if (!accepts()) throw new Error("not now");
      },
    },
  });
  await world.connect({
    appId: "A1",
    userId: "UALICE",
    ownerId: "owner-alice",
    hears: { kinds: ["public_channel"] },
  });
  // A frame is written (every 30 s of the clock): the place where the hole will begin.
  world.fake.advance(40_000);
  world.fake.say({ channel: "CGEN1", user: "UCAROL", text: "before the drop" });
  await world.settle();
  const before = await journal.lastFrame("A1");
  expect(before).not.toBeNull();
  world.fake.dropConnections("A1");
  await world.settle();
  return { world, journal, calls, before };
}

describe("a gap the project does not take", () => {
  test("is told again with waiting, and the last frame does not advance until it is taken", async () => {
    let open = false;
    const { world, journal, calls, before } = await rig(() => open);
    await until(() => calls.length >= 3);
    expect(calls.length).toBeGreaterThanOrEqual(3);
    // Frames keep coming, and none of them is written while the gap is owed.
    world.fake.advance(40_000);
    world.fake.say({ channel: "CGEN1", user: "UCAROL", text: "while owed" });
    await world.settle();
    expect(await journal.lastFrame("A1")).toBe(before);
    open = true;
    const owed = calls.length;
    await until(() => calls.length > owed);
    await tick(10);
    const settledCalls = calls.length;
    world.fake.advance(40_000);
    world.fake.say({ channel: "CGEN1", user: "UCAROL", text: "after it was taken" });
    await world.settle();
    expect(calls.length).toBe(settledCalls);
    expect(await journal.lastFrame("A1")).toBeGreaterThan(before ?? 0);
    await world.stop();
  });

  test("survives a stop between: the next run reports it again from before the hole", async () => {
    const { world, journal, calls, before } = await rig(() => false);
    await until(() => calls.length >= 2);
    const told = calls.length;
    await world.stop();
    await tick(30);
    // A stop ends the waiting and does not write the frame past the hole.
    expect(calls.length).toBeLessThanOrEqual(told + 1);
    expect(await journal.lastFrame("A1")).toBe(before);
    const again: { from: number | null }[] = [];
    const next = await world.slack.listen({
      onMessage: async () => undefined,
      createSocket: (url) => world.fake.createSocket(url),
      random: () => 0,
      stableAfterMs: 0,
      maintainEveryMs: 0,
      onGap: (gap) => void again.push(gap),
    });
    await until(() => again.length > 0);
    expect(again[0]?.from).toBe(before);
    await next.stop();
  });
});

// A gap the project does not take is told again with waiting that grows up to a ceiling, one gap after the other, and a stop ends the
// waiting at once (no timer is left behind).
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createTestWorld } from "./testing.ts";

const tick = (ms = 0) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function until(condition: () => boolean, ms = 4000) {
  const end = Date.now() + ms;
  while (!condition() && Date.now() < end) await tick(2);
}

/** The timers of the given lengths that were made, and the ones of them that are still on. */
function watchTimers(lengths: readonly number[]) {
  const made: number[] = [];
  const live = new Set<unknown>();
  const real = { setTimeout, clearTimeout };
  globalThis.setTimeout = ((
    handler: (...args: unknown[]) => void,
    ms?: number,
    ...rest: unknown[]
  ) => {
    const handle = real.setTimeout(
      (...args: unknown[]) => {
        live.delete(handle);
        handler(...args);
      },
      ms,
      ...rest,
    );
    if (typeof ms === "number" && lengths.includes(ms)) {
      made.push(ms);
      live.add(handle);
    }
    return handle;
  }) as unknown as typeof setTimeout;
  globalThis.clearTimeout = ((handle: never) => {
    live.delete(handle);
    real.clearTimeout(handle);
  }) as typeof clearTimeout;
  return { made, live, restore: () => void Object.assign(globalThis, real) };
}

let timers: ReturnType<typeof watchTimers> | null = null;
afterEach(() => {
  timers?.restore();
  timers = null;
});
beforeEach(() => void (timers = null));

async function drop(world: Awaited<ReturnType<typeof createTestWorld>>) {
  world.fake.advance(40_000);
  world.fake.say({ channel: "CGEN1", user: "UCAROL", text: "a frame is written" });
  await world.settle();
  world.fake.dropConnections("A1");
}

describe("a gap the project does not take", () => {
  test("is told again after a wait that doubles up to the ceiling", async () => {
    timers = watchTimers([7, 14, 25]);
    let calls = 0;
    const world = await createTestWorld({
      listen: {
        maintainEveryMs: 0,
        baseBackoffMs: 7,
        maxBackoffMs: 25,
        random: () => 1,
        onGap: async () => {
          calls += 1;
          if (calls < 5) throw new Error("not now");
        },
      },
    });
    await world.connect({ appId: "A1", userId: "UALICE", ownerId: "oa" });
    await world.settle();
    timers.made.length = 0;
    await drop(world);
    await until(() => calls >= 5);
    expect(calls).toBe(5);
    expect(timers.made.slice(0, 4)).toEqual([7, 14, 25, 25]);
    await world.stop();
  });

  test("leaves no timer when the stop comes while it waits", async () => {
    timers = watchTimers([4321]);
    let calls = 0;
    const world = await createTestWorld({
      listen: {
        maintainEveryMs: 0,
        baseBackoffMs: 4321,
        maxBackoffMs: 4321,
        random: () => 1,
        onGap: async () => {
          calls += 1;
          throw new Error("not now");
        },
      },
    });
    await world.connect({ appId: "A1", userId: "UALICE", ownerId: "oa" });
    await world.settle();
    await drop(world);
    await until(() => timers!.live.size > 0);
    expect(timers.live.size).toBe(1);
    await world.listening.stop({ timeoutMs: 100 });
    await tick(20);
    expect(timers.live.size).toBe(0);
    expect(calls).toBe(1);
  });

  test("keeps the order: the next gap waits until the first is taken", async () => {
    const told: (number | null)[] = [];
    let open = false;
    const world = await createTestWorld({
      listen: {
        maintainEveryMs: 0,
        baseBackoffMs: 1,
        maxBackoffMs: 4,
        onGap: async (gap) => {
          told.push(gap.to);
          if (!open) throw new Error("not now");
        },
      },
    });
    await world.connect({ appId: "A1", userId: "UALICE", ownerId: "oa" });
    await world.settle();
    await drop(world);
    await until(() => told.length >= 2);
    const first = told[0];
    await drop(world);
    await tick(150);
    expect(told.every((to) => to === first)).toBe(true);
    open = true;
    await until(() => told.some((to) => to !== first));
    expect(told.some((to) => to !== first)).toBe(true);
    await world.stop();
  });
});

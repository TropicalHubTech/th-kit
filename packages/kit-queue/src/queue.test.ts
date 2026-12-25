import { describe, expect, test } from "bun:test";
import {
  computeBackoffMs,
  createFakeClock,
  createJobRegistry,
  createMemoryQueue,
  createRecurringScheduler,
  createWorker,
  defineJob,
  defineRecurring,
  enqueue,
  nextCronTime,
  parseCron,
  QueueDeclarationError,
} from "./index.ts";
import { createPostgresStore } from "./postgres.ts";
import { runQueueConformance } from "./testing.ts";

runQueueConformance("memory", async (clock) => {
  const queue = createMemoryQueue({ clock });
  return { driver: () => queue };
});

const asPayload = (value: unknown) => value as { n?: number };
const base = { schema: asPayload, handler: async () => {} };

describe("declarations fail loud at boot", () => {
  test("a duplicate kind names both queues and says what to do", () => {
    const first = defineJob({ ...base, kind: "dup.job" });
    const second = defineJob({ ...base, kind: "dup.job", queue: "other" });
    expect(() => createJobRegistry([first, second])).toThrow(
      /declared twice.*"default" and "other".*rename/s,
    );
  });

  test("bad job fields are refused with the fix", () => {
    expect(() => defineJob({ ...base, kind: "Bad Kind" })).toThrow(QueueDeclarationError);
    expect(() => defineJob({ ...base, kind: "a.b", attempts: 0 })).toThrow(
      /attempts must be an integer >= 1/,
    );
    expect(() => defineJob({ ...base, kind: "a.b", timeoutMs: 0 })).toThrow(/timeoutMs/);
    expect(() => defineJob({ ...base, kind: "a.b", backoff: { baseMs: 10, maxMs: 5 } })).toThrow(
      /backoff/,
    );
    expect(() => defineJob({ kind: "a.b", handler: async () => {} } as never)).toThrow(
      /schema is missing/,
    );
  });

  test("a worker refuses a drained queue with no job, and a heartbeat that can lose a healthy lease", () => {
    const job = defineJob({ ...base, kind: "a.b" });
    const driver = createMemoryQueue();
    expect(() => createWorker({ driver, jobs: [job], queues: { defualt: 2 } })).toThrow(
      /no job is declared on it/,
    );
    expect(() =>
      createWorker({
        driver,
        jobs: [job],
        queues: { default: 2 },
        timing: { leaseMs: 10_000, heartbeatMs: 6_000 },
      }),
    ).toThrow(/half of leaseMs/);
    expect(() => createWorker({ driver, jobs: [job], queues: { default: 0 } })).toThrow(
      /concurrency/,
    );
  });

  test("dedupe without a concurrency key is refused: there is nothing to compare by", async () => {
    const job = defineJob({ kind: "x.dedupe", schema: (value) => value, handler: async () => {} });
    await expect(enqueue(createMemoryQueue().store, job, {}, { dedupe: "queued" })).rejects.toThrow(
      /concurrencyKey/,
    );
  });

  test("allowEmptyQueues lets a worker drain a queue no job is declared on", async () => {
    const job = defineJob({ ...base, kind: "a.b" });
    const driver = createMemoryQueue();
    const worker = createWorker({
      driver,
      jobs: [job],
      queues: { default: 1, spare: 1 },
      allowEmptyQueues: true,
    });
    expect(await worker.processAvailable()).toBe(0);
    await worker.stop();
  });

  test("a payload that fails the schema never reaches the queue", async () => {
    const strict = defineJob({
      kind: "strict.job",
      schema: (value: unknown) => {
        if (typeof (value as { n?: unknown })?.n !== "number")
          throw new Error("n must be a number");
        return value as { n: number };
      },
      handler: async () => {},
    });
    const driver = createMemoryQueue();
    await expect(enqueue(driver.store, strict, { n: "x" as never })).rejects.toThrow(
      /n must be a number/,
    );
    expect(await driver.store.countUnhandled([])).toEqual([]);
  });

  test("a row whose payload no longer fits the schema dies as invalid_payload instead of running", async () => {
    const strict = defineJob({
      kind: "strict.job",
      schema: (value: unknown) => {
        if (typeof (value as { n?: unknown })?.n !== "number")
          throw new Error("n must be a number");
        return value as { n: number };
      },
      handler: async () => {
        throw new Error("must not run");
      },
      attempts: 3,
    });
    const driver = createMemoryQueue();
    const { id } = await driver.store.enqueue({
      queue: "default",
      kind: "strict.job",
      payload: { n: "x" },
      maxAttempts: 3,
    });
    const worker = createWorker({ driver, jobs: [strict], queues: { default: 1 } });
    await worker.processAvailable();
    expect(await driver.store.inspect(id)).toMatchObject({ status: "failed", attempts: 1 });
    expect((await driver.store.inspect(id))?.lastError).toContain("invalid_payload");
  });
});

describe("postgres claim on any client", () => {
  test("a claim refused by the unique index is picked again, whatever the client calls the SQLSTATE", async () => {
    for (const field of ["errno", "code"]) {
      let calls = 0;
      const client = {
        async query() {
          if (calls++ === 0) throw Object.assign(new Error("duplicate key"), { [field]: "23505" });
          return [];
        },
      } as unknown as Parameters<typeof createPostgresStore>[0];
      const claimed = await createPostgresStore(client).claim({
        queue: "default",
        workerId: "w",
        kinds: ["a.job"],
        limit: 1,
      });
      expect(claimed).toEqual([]);
      expect(calls).toBe(2);
    }
  });
});

describe("backoff", () => {
  test("doubles to the ceiling with equal jitter", () => {
    const policy = { baseMs: 1_000, maxMs: 8_000 };
    expect([1, 2, 3, 4, 5].map((attempt) => computeBackoffMs(attempt, policy, () => 0))).toEqual([
      500, 1_000, 2_000, 4_000, 4_000,
    ]);
    expect([1, 5].map((attempt) => computeBackoffMs(attempt, policy, () => 1))).toEqual([
      1_000, 8_000,
    ]);
  });
});

describe("cron", () => {
  test("next fire time in UTC and in a zone", () => {
    const after = new Date("2030-03-04T10:07:30.000Z");
    expect(nextCronTime("*/15 * * * *", after).toISOString()).toBe("2030-03-04T10:15:00.000Z");
    expect(nextCronTime("0 3 * * *", after).toISOString()).toBe("2030-03-05T03:00:00.000Z");
    // 03:00 in Sao Paulo (UTC-3, no daylight saving) is 06:00 UTC.
    expect(nextCronTime("0 3 * * *", after, "America/Sao_Paulo").toISOString()).toBe(
      "2030-03-05T06:00:00.000Z",
    );
    expect(nextCronTime("30 9 * * 1-5", new Date("2030-03-08T10:00:00.000Z")).toISOString()).toBe(
      "2030-03-11T09:30:00.000Z",
    );
    expect(nextCronTime("0 0 1 * *", after).toISOString()).toBe("2030-04-01T00:00:00.000Z");
  });

  test("a time zone with daylight saving keeps the local hour across the change", () => {
    // New York changes on 2030-03-10: 02:30 local is 07:30 UTC before and 06:30 UTC after... 09:00 local is stable.
    expect(
      nextCronTime(
        "0 9 * * *",
        new Date("2030-03-09T15:00:00.000Z"),
        "America/New_York",
      ).toISOString(),
    ).toBe("2030-03-10T13:00:00.000Z");
    expect(
      nextCronTime(
        "0 9 * * *",
        new Date("2030-03-08T15:00:00.000Z"),
        "America/New_York",
      ).toISOString(),
    ).toBe("2030-03-09T14:00:00.000Z");
  });

  test("a fixed hour that the end of daylight saving repeats fires once, and an every-hour schedule fires in both", () => {
    // New York goes back on 2030-11-03: 01:30 happens at 05:30 and again at 06:30 UTC.
    const first = new Date("2030-11-03T05:30:00.000Z");
    expect(nextCronTime("30 1 * * *", first, "America/New_York").toISOString()).toBe(
      "2030-11-04T06:30:00.000Z",
    );
    expect(nextCronTime("30 * * * *", first, "America/New_York").toISOString()).toBe(
      "2030-11-03T06:30:00.000Z",
    );
  });

  test("the start of daylight saving does not skip the midnight after it", () => {
    // New York goes forward on Sunday 2027-03-14, a day of 23 hours.
    expect(
      nextCronTime(
        "0 0 * * 1",
        new Date("2027-03-13T12:00:00.000Z"),
        "America/New_York",
      ).toISOString(),
    ).toBe("2027-03-15T04:00:00.000Z");
    // Santiago has no midnight on the day it goes forward (2026-09-06, from 00:00 to 01:00): its next one is a day later.
    expect(
      nextCronTime(
        "30 1 6 9 *",
        new Date("2026-09-01T12:00:00.000Z"),
        "America/Santiago",
      ).toISOString(),
    ).toBe("2026-09-06T04:30:00.000Z");
    expect(
      nextCronTime(
        "0 0 7 9 *",
        new Date("2026-09-05T12:00:00.000Z"),
        "America/Santiago",
      ).toISOString(),
    ).toBe("2026-09-07T03:00:00.000Z");
  });

  test("bad expressions say what is wrong", () => {
    expect(() => parseCron("* * * *")).toThrow(/expected 5 fields/);
    expect(() => parseCron("61 * * * *")).toThrow(/minute.*outside 0-59/);
    expect(() => nextCronTime("0 0 31 2 *", new Date())).toThrow(/never fires/);
  });
});

describe("recurring jobs", () => {
  const tick = defineJob({ kind: "recurring.tick", schema: asPayload, handler: async () => {} });

  test("several processes sharing a queue enqueue exactly one job per tick, and none is replayed after a pause", async () => {
    const clock = createFakeClock(new Date("2030-01-01T00:00:10.000Z"));
    const queue = createMemoryQueue({ clock });
    const entry = defineRecurring({
      name: "every-minute",
      job: tick,
      cron: "* * * * *",
      payload: {},
    });
    const processes = Array.from({ length: 4 }, () =>
      createRecurringScheduler({ store: queue.store, entries: [entry], clock }),
    );
    const fireAll = async () =>
      (await Promise.all(processes.map((scheduler) => scheduler.fireDue()))).reduce(
        (a, b) => a + b,
        0,
      );
    // What a worker does with what was enqueued, so that the next tick is not left out for one still waiting.
    const work = async () => {
      const claimed = await queue.store.claim({
        queue: "default",
        workerId: "w",
        kinds: [tick.kind],
        limit: 10,
      });
      for (const job of claimed) await queue.store.complete(job.id, "w", { clearPayload: false });
      return claimed.length;
    };
    expect(await fireAll()).toBe(0); // not due yet
    clock.advance(50_000); // 00:01:00
    expect(await fireAll()).toBe(1);
    expect(await fireAll()).toBe(0);
    expect(await work()).toBe(1);
    clock.advance(60_000);
    expect(await fireAll()).toBe(1);
    expect(await work()).toBe(1);
    clock.advance(10 * 60_000); // a long pause: only the latest tick runs
    expect(await fireAll()).toBe(1);
    expect(await work()).toBe(1);
  });

  test("behind a tick that still runs, one waits and no more pile up", async () => {
    const clock = createFakeClock();
    const queue = createMemoryQueue({ clock });
    const entry = defineRecurring({ name: "sweep", job: tick, everyMs: 5_000, payload: {} });
    const scheduler = createRecurringScheduler({ store: queue.store, entries: [entry], clock });
    const claim = (workerId: string) =>
      queue.store.claim({ queue: "default", workerId, kinds: [tick.kind], limit: 5 });
    clock.advance(5_000);
    await scheduler.fireDue();
    const [first] = await claim("old");
    clock.advance(5_000);
    expect(await scheduler.fireDue()).toBe(1);
    for (let interval = 0; interval < 3; interval++) {
      clock.advance(5_000);
      expect(await scheduler.fireDue()).toBe(0);
    }
    expect(await claim("new")).toEqual([]);
    await queue.store.complete(first?.id ?? "", "old", { clearPayload: false });
    expect(await claim("new")).toHaveLength(1);
  });

  test("a waiting tick of a kind nobody handles any more does not stop the routine", async () => {
    const clock = createFakeClock();
    const queue = createMemoryQueue({ clock });
    const schedule = (kind: string) => {
      const job = defineJob({ kind, schema: asPayload, handler: async () => {} });
      const entry = defineRecurring({ name: "sweep", job, everyMs: 5_000, payload: {} });
      return createRecurringScheduler({ store: queue.store, entries: [entry], clock });
    };
    const before = schedule("recurring.before");
    const after = schedule("recurring.after");
    clock.advance(5_000);
    await before.fireDue();
    // The next version renamed the job: what the one before queued is never claimed.
    clock.advance(5_000);
    expect(await after.fireDue()).toBe(1);
    expect(
      await queue.store.claim({
        queue: "default",
        workerId: "new",
        kinds: ["recurring.after"],
        limit: 5,
      }),
    ).toHaveLength(1);
  });

  test("intervals align to the epoch so every process agrees", async () => {
    const clock = createFakeClock(new Date("2030-01-01T00:00:01.234Z"));
    const queue = createMemoryQueue({ clock });
    const entry = defineRecurring({ name: "every-5s", job: tick, everyMs: 5_000, payload: {} });
    const scheduler = createRecurringScheduler({ store: queue.store, entries: [entry], clock });
    clock.advance(3_766);
    expect(await scheduler.fireDue()).toBe(1);
    expect((await queue.store.inspect("1"))?.idempotencyKey).toBe(
      "recurring:every-5s:2030-01-01T00:00:05.000Z",
    );
  });

  test("bad declarations fail at boot", () => {
    expect(() => defineRecurring({ name: "x", job: tick, payload: {} })).toThrow(
      /exactly one of cron or everyMs/,
    );
    expect(() =>
      defineRecurring({ name: "x", job: tick, cron: "* * * * *", everyMs: 5_000, payload: {} }),
    ).toThrow(/exactly one/);
    expect(() => defineRecurring({ name: "x", job: tick, everyMs: 10, payload: {} })).toThrow(
      />= 1000/,
    );
    expect(() =>
      defineRecurring({
        name: "x",
        job: tick,
        cron: "* * * * *",
        timeZone: "Mars/Base",
        payload: {},
      }),
    ).toThrow(/unknown time zone/);
    const queue = createMemoryQueue();
    const entry = defineRecurring({ name: "same", job: tick, everyMs: 5_000, payload: {} });
    expect(() => createRecurringScheduler({ store: queue.store, entries: [entry, entry] })).toThrow(
      /declared twice/,
    );
  });

  test("onError receives an enqueue failure with the entry name, kind and queue", async () => {
    const { store } = createMemoryQueue();
    const failing = { ...store, enqueue: async () => Promise.reject(new Error("db down")) };
    const entry = defineRecurring({ name: "every-5s", job: tick, everyMs: 5_000, payload: {} });
    const clock = createFakeClock();
    const reported: { message: string; name: string; kind: string; queue: string }[] = [];
    const scheduler = createRecurringScheduler({
      store: failing,
      entries: [entry],
      clock,
      onError: (error, context) => reported.push({ message: (error as Error).message, ...context }),
    });
    clock.advance(5_000);
    expect(await scheduler.fireDue()).toBe(0);
    expect(reported).toEqual([
      { message: "db down", name: "every-5s", kind: "recurring.tick", queue: "default" },
    ]);
  });

  test("a tick that could not be enqueued is tried again, once, and a later tick takes its place", async () => {
    const { store } = createMemoryQueue();
    let isDown = true;
    const keys: (string | undefined)[] = [];
    const flaky: typeof store = {
      ...store,
      enqueue: async (input) => {
        if (isDown) throw new Error("db down");
        keys.push(input.idempotencyKey ?? undefined);
        return store.enqueue(input);
      },
    };
    const entry = defineRecurring({ name: "hourly", job: tick, everyMs: 3_600_000, payload: {} });
    const clock = createFakeClock();
    const due = entry.nextAfter(clock.now());
    const scheduler = createRecurringScheduler({ store: flaky, entries: [entry], clock });
    clock.advance(3_600_000);
    expect(await scheduler.fireDue()).toBe(0);
    isDown = false;
    clock.advance(5_000);
    expect(await scheduler.fireDue()).toBe(1);
    expect(await scheduler.fireDue()).toBe(0);
    expect(keys).toEqual([`recurring:hourly:${due.toISOString()}`]);
    isDown = true;
    clock.advance(3_600_000);
    await scheduler.fireDue();
    isDown = false;
    clock.advance(3_600_000);
    await scheduler.fireDue();
    expect(keys.slice(1)).toEqual([
      `recurring:hourly:${new Date(due.getTime() + 2 * 3_600_000).toISOString()}`,
    ]);
  });

  test("while the database is away the timer waits between tries instead of spinning", async () => {
    const { store } = createMemoryQueue();
    let tries = 0;
    const failing = {
      ...store,
      enqueue: async () => {
        tries += 1;
        throw new Error("db down");
      },
    };
    const entry = defineRecurring({ name: "hourly", job: tick, everyMs: 3_600_000, payload: {} });
    const clock = createFakeClock();
    const scheduler = createRecurringScheduler({ store: failing, entries: [entry], clock });
    clock.advance(3_600_000);
    scheduler.start();
    await Bun.sleep(100);
    scheduler.stop();
    expect(tries).toBe(1);
  });

  test("a started worker enqueues its recurring entries and runs them", async () => {
    let ran = 0;
    const job = defineJob({
      kind: "recurring.run",
      schema: asPayload,
      handler: async () => void ran++,
    });
    const entry = defineRecurring({ name: "fast", job, everyMs: 1_000, payload: {} });
    const driver = createMemoryQueue();
    const worker = createWorker({
      driver,
      jobs: [job],
      queues: { default: 1 },
      recurring: [entry],
      timing: { pollMs: 20 },
    });
    await worker.start();
    const deadline = Date.now() + 4_000;
    while (ran === 0 && Date.now() < deadline) await Bun.sleep(25);
    await worker.stop();
    expect(ran).toBeGreaterThanOrEqual(1);
  });
});

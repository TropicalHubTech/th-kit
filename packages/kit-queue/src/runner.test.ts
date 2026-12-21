import { describe, expect, test } from "bun:test";
import {
  createFakeClock,
  createMemoryQueue,
  createWorker,
  defineJob,
  enqueue,
  RetryLaterError,
  type JobOutcome,
  type QueueDriver,
  type QueueStore,
} from "./index.ts";

const asPayload = (value: unknown) => value as { n?: number };

/** A driver over the in-memory queue whose store has some methods replaced: a database that misbehaves on cue. */
function driverWith(changes: (store: QueueStore) => Partial<QueueStore>) {
  const queue = createMemoryQueue({ clock: createFakeClock() });
  const connection = { ...queue.openSystem(), store: { ...queue.store, ...changes(queue.store) } };
  const driver: QueueDriver = {
    openQueue: () => connection,
    openSystem: () => connection,
    close: async () => {},
  };
  return { driver, store: queue.store };
}

describe("a finished job whose success could not be stored", () => {
  for (const lost of ["request", "answer"] as const)
    test(`stays a success when the database loses the ${lost} once`, async () => {
      let tries = 0;
      const { driver, store } = driverWith((real) => ({
        async complete(...args) {
          tries += 1;
          if (tries > 1) return real.complete(...args);
          if (lost === "answer") await real.complete(...args);
          throw new Error("connection reset");
        },
      }));
      let runs = 0;
      const charge = defineJob({
        kind: "card.charge",
        schema: asPayload,
        handler: async () => void (runs += 1),
      });
      const outcomes: string[] = [];
      const worker = createWorker({
        driver,
        jobs: [charge],
        queues: { default: 1 },
        onOutcome: ({ status }) => void outcomes.push(status),
      });
      const { id } = await enqueue(store, charge, {});
      await worker.processAvailable();
      expect((await store.inspect(id))?.status).toBe("succeeded");
      expect(outcomes).toEqual(["succeeded"]);
      expect(runs).toBe(1);
    });

  test("is left to the lease sweep while the database stays down, never reported as a failure of the handler", async () => {
    const { driver, store } = driverWith(() => ({
      complete: async () => {
        throw new Error("connection reset");
      },
    }));
    const charge = defineJob({ kind: "card.charge", schema: asPayload, handler: async () => {} });
    const outcomes: string[] = [];
    const errors: unknown[] = [];
    const worker = createWorker({
      driver,
      jobs: [charge],
      queues: { default: 1 },
      onOutcome: ({ status }) => void outcomes.push(status),
      onError: (error) => void errors.push(error),
    });
    const { id } = await enqueue(store, charge, {});
    await worker.processAvailable();
    expect((await store.inspect(id))?.status).toBe("running");
    expect(outcomes).toEqual([]);
    expect(errors).toHaveLength(1);
  });
});

describe("hooks that throw", () => {
  const failing = defineJob({
    kind: "always.fails",
    schema: asPayload,
    handler: async () => {
      throw new Error("no");
    },
    onOutcome: () => {
      throw new Error("broken job hook");
    },
  });

  test("a throwing onError or job hook stops neither the worker nor the other hooks", async () => {
    const queue = createMemoryQueue();
    const outcomes: string[] = [];
    const worker = createWorker({
      driver: queue,
      jobs: [failing],
      queues: { default: 1 },
      onOutcome: ({ status }) => void outcomes.push(status),
      onError: () => {
        throw new Error("broken error hook");
      },
    });
    await enqueue(queue.store, failing, {});
    await enqueue(queue.store, failing, {});
    expect(await worker.processAvailable()).toBe(2);
    expect(outcomes).toEqual(["dead", "dead"]);
  });

  test("a purge that failed reaches onError, like every other failure", async () => {
    const { driver } = driverWith(() => ({
      purgeFinished: async () => {
        throw new Error("no connection");
      },
    }));
    const phases: string[] = [];
    const worker = createWorker({
      driver,
      jobs: [failing],
      queues: { default: 1 },
      retention: { succeededDays: 1, failedDays: 1 },
      onError: (_error, { phase }) => void phases.push(phase),
    });
    expect(await worker.purge()).toBe(0);
    expect(phases).toEqual(["purge"]);
  });
});

test("a RetryLaterError whose delay is not a number of ms waits the declared backoff", async () => {
  const clock = createFakeClock();
  const queue = createMemoryQueue({ clock });
  const outcomes: JobOutcome<unknown, unknown>[] = [];
  const job = defineJob({
    kind: "rate.limited",
    schema: asPayload,
    attempts: 2,
    backoff: { baseMs: 1_000, maxMs: 1_000 },
    handler: async ({ attempt }) => {
      // What `Number("Wed, 21 Oct 2015 07:28:00 GMT")` gives for a Retry-After sent as a date.
      if (attempt === 1) throw new RetryLaterError("slow down", Number.NaN);
    },
  });
  const worker = createWorker({
    driver: queue,
    jobs: [job],
    queues: { default: 1 },
    random: () => 1,
    onOutcome: (outcome) => void outcomes.push(outcome),
  });
  const { id } = await enqueue(queue.store, job, {});
  await worker.processAvailable();
  expect(outcomes[0]).toMatchObject({ status: "retrying", delayMs: 1_000 });
  clock.advance(1_000);
  await worker.processAvailable();
  expect((await queue.store.inspect(id))?.status).toBe("succeeded");
});

test("a timeout longer than a timer can hold (Infinity included) does not abort the job at once", async () => {
  const queue = createMemoryQueue();
  const job = defineJob({
    kind: "no.timeout",
    schema: asPayload,
    timeoutMs: Number.POSITIVE_INFINITY,
    handler: () => new Promise<void>((resolve) => setTimeout(resolve, 25)),
  });
  const worker = createWorker({ driver: queue, jobs: [job], queues: { default: 1 } });
  const { id } = await enqueue(queue.store, job, {});
  await worker.processAvailable();
  expect(await queue.store.inspect(id)).toMatchObject({ status: "succeeded", lastError: null });
});

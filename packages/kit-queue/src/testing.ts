import { describe, expect, test } from "bun:test";
import { PermanentJobError, RetryLaterError } from "./errors.ts";
import { defineJob } from "./job.ts";
import { createFakeClock, type FakeClock } from "./memory.ts";
import { enqueue } from "./enqueue.ts";
import { createWorker } from "./worker.ts";
import type { JobDefinition, QueueDriver, QueueStore } from "./types.ts";

export { createFakeClock, type FakeClock };

// Conformance suite exported for drivers and consumers: the guarantees every queue driver must keep, checked with a fake clock.

export interface QueueConformanceSetup {
  /** A fresh, empty queue for this test, built on the given clock. Called once per test. */
  (clock: FakeClock): Promise<{
    /** Opens a driver on the same underlying queue (called once per worker: each worker closes its own). */
    driver(): QueueDriver;
    cleanup?(): Promise<void>;
  }>;
}

interface Payload {
  n?: number;
  secret?: string;
}
const parsePayload = (value: unknown): Payload => value as Payload;

async function waitUntil(
  condition: () => boolean | Promise<boolean>,
  timeoutMs = 10_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await condition())) {
    if (Date.now() > deadline) throw new Error("conformance: timed out waiting for the queue");
    await Bun.sleep(10);
  }
}

const FAST = {
  pollMs: 20,
  sweepMs: 60_000,
  leaseMs: 60_000,
  heartbeatMs: 20_000,
  shutdownGraceMs: 2_000,
};

export function runQueueConformance(
  name: string,
  setup: QueueConformanceSetup,
  skip = false,
): void {
  const suite = skip ? describe.skip : describe;
  suite(`queue conformance: ${name}`, () => {
    async function scenario(
      body: (context: {
        clock: FakeClock;
        driver: () => QueueDriver;
        store: QueueStore;
      }) => Promise<void>,
    ) {
      const clock = createFakeClock();
      const made = await setup(clock);
      const probe = made.driver();
      try {
        await body({ clock, driver: made.driver, store: probe.openSystem().store });
      } finally {
        await probe.close();
        await made.cleanup?.();
      }
    }
    const noop = defineJob({
      kind: "conformance.noop",
      schema: parsePayload,
      handler: async () => {},
      attempts: 3,
    });
    const put = (
      store: QueueStore,
      job: JobDefinition<Payload, unknown>,
      payload: Payload = {},
      options = {},
    ) => enqueue(store, job, payload, options);

    test("claim exclusivity: concurrent claimers never share a job and none is lost", async () => {
      await scenario(async ({ store }) => {
        const total = 120;
        for (let n = 0; n < total; n++) await put(store, noop, { n });
        const claimed: string[] = [];
        await Promise.all(
          Array.from({ length: 8 }, (_, index) =>
            (async () => {
              for (;;) {
                const jobs = await store.claim({
                  queue: "default",
                  workerId: `w${index}`,
                  kinds: [noop.kind],
                  limit: 3,
                });
                if (jobs.length === 0) return;
                claimed.push(...jobs.map((job) => job.id));
              }
            })(),
          ),
        );
        expect(claimed.length).toBe(total);
        expect(new Set(claimed).size).toBe(total);
      });
    });

    test("no double run: several workers drain one queue and every job ran exactly once", async () => {
      await scenario(async ({ driver, store }) => {
        const ran = new Map<number, number>();
        const job = defineJob({
          kind: "conformance.count",
          schema: parsePayload,
          attempts: 2,
          handler: async ({ payload }) => {
            await Bun.sleep(1);
            ran.set(payload.n as number, (ran.get(payload.n as number) ?? 0) + 1);
          },
        });
        const total = 90;
        for (let n = 0; n < total; n++) await put(store, job, { n });
        const workers = Array.from({ length: 3 }, (_, index) =>
          createWorker({
            driver: driver(),
            jobs: [job],
            queues: { default: 4 },
            workerId: `worker-${index}`,
            timing: FAST,
          }),
        );
        await Promise.all(workers.map((worker) => worker.start()));
        await waitUntil(() => ran.size === total);
        await Promise.all(workers.map((worker) => worker.stop()));
        expect([...ran.values()].every((count) => count === 1)).toBe(true);
      });
    });

    test("idempotency: the same key on the same queue enqueues once, another queue is independent", async () => {
      await scenario(async ({ store }) => {
        const first = await put(store, noop, {}, { idempotencyKey: "k1" });
        const again = await put(store, noop, {}, { idempotencyKey: "k1" });
        const other = await put(
          store,
          defineJob({
            kind: "conformance.noop",
            queue: "other",
            schema: parsePayload,
            handler: async () => {},
          }),
          {},
          { idempotencyKey: "k1" },
        );
        expect(first.created).toBe(true);
        expect(again).toEqual({ id: first.id, created: false });
        expect(other.created).toBe(true);
        expect(other.id).not.toBe(first.id);
        const race = await Promise.all(
          Array.from({ length: 6 }, () => put(store, noop, {}, { idempotencyKey: "race" })),
        );
        expect(race.filter((result) => result.created).length).toBe(1);
        expect(new Set(race.map((result) => result.id)).size).toBe(1);
      });
    });

    test("concurrency key: one job of a key runs at a time, the others wait their turn", () =>
      scenario(async ({ store }) => {
        const keyed = (concurrencyKey?: string) =>
          enqueue(store, noop, {}, concurrencyKey ? { concurrencyKey } : {});
        const first = await keyed("a");
        const second = await keyed("a");
        const other = await keyed("b");
        const free = await keyed();
        const claim = async () =>
          (
            await store.claim({
              queue: noop.queue,
              workerId: "w",
              kinds: [noop.kind],
              limit: 10,
            })
          ).map((job) => job.id);
        expect(await claim()).toEqual([first.id, other.id, free.id]);
        expect(await claim()).toEqual([]);
        await store.complete(first.id, "w", { clearPayload: false });
        expect(await claim()).toEqual([second.id]);
      }));

    test("a stopping worker keeps the lease of what it still runs, so no other worker runs it again", () =>
      scenario(async ({ clock, driver, store }) => {
        let runs = 0;
        const finish = Promise.withResolvers<undefined>();
        const long = defineJob({
          kind: "conformance.long",
          schema: parsePayload,
          attempts: 2,
          timeoutMs: 600_000,
          handler: async () => {
            runs += 1;
            await finish.promise;
          },
        });
        // Which look the leaving worker last renewed its lease in: the beats are waited for, never slept through.
        let look = 0;
        let renewedIn = 0;
        const watched = (): QueueDriver => {
          const inner = driver();
          return {
            openSystem: () => inner.openSystem(),
            close: () => inner.close(),
            openQueue: (queue, slots) => {
              const connection = inner.openQueue(queue, slots);
              const { store } = connection;
              return {
                ...connection,
                store: {
                  ...store,
                  renewLeases: async (ids, workerId) => {
                    const startedIn = look;
                    const kept = await store.renewLeases(ids, workerId);
                    renewedIn = Math.max(renewedIn, startedIn);
                    return kept;
                  },
                },
              };
            },
          };
        };
        const worker = (workerId: string) =>
          createWorker({
            driver: workerId === "leaving" ? watched() : driver(),
            jobs: [long],
            queues: { default: 1 },
            workerId,
            timing: { ...FAST, heartbeatMs: 20 },
          });
        const leaving = worker("leaving");
        const other = worker("other");
        await leaving.start();
        const { id } = await put(store, long);
        await waitUntil(() => runs === 1);
        const stopped = leaving.stop(30_000);
        // Two leases go by while it drains, with a beat after each step of the clock and before the other looks.
        let hasKeptBeating = true;
        while (hasKeptBeating && look < 4) {
          look += 1;
          clock.advance(FAST.leaseMs / 2);
          hasKeptBeating = await waitUntil(() => renewedIn === look, 2_000).then(
            () => true,
            () => false,
          );
          await other.sweep();
        }
        const whileDraining = (await store.inspect(id))?.status;
        finish.resolve(undefined);
        await stopped;
        expect(hasKeptBeating).toBe(true);
        expect(whileDraining).toBe("running");
        expect((await store.inspect(id))?.status).toBe("succeeded");
        expect(runs).toBe(1);
        await other.stop();
      }));

    test("concurrency key: workers claiming at once never run two jobs of the same key together", () =>
      scenario(async ({ driver, store }) => {
        const running = new Map<number, number>();
        let overlaps = 0;
        let done = 0;
        const exclusive = defineJob({
          kind: "conformance.exclusive",
          schema: parsePayload,
          handler: async ({ payload }) => {
            const key = payload.n ?? 0;
            const now = (running.get(key) ?? 0) + 1;
            running.set(key, now);
            if (now > 1) overlaps++;
            await Bun.sleep(2);
            running.set(key, now - 1);
            done++;
          },
        });
        for (let index = 0; index < 40; index++)
          await enqueue(store, exclusive, { n: index % 3 }, { concurrencyKey: `k${index % 3}` });
        const workers = [0, 1, 2, 3].map((n) =>
          createWorker({
            driver: driver(),
            jobs: [exclusive],
            queues: { default: 4 },
            workerId: `w${n}`,
            timing: FAST,
          }),
        );
        await Promise.all(workers.map((worker) => worker.start()));
        try {
          await waitUntil(() => done === 40, 20_000);
        } finally {
          await Promise.all(workers.map((worker) => worker.stop()));
        }
        expect(overlaps).toBe(0);
      }));

    test("concurrency key: the job of a dead worker holds its key only until the lease sweep", () =>
      scenario(async ({ clock, store }) => {
        const once = defineJob({
          kind: "conformance.once",
          schema: parsePayload,
          handler: async () => {},
        });
        await enqueue(store, once, {}, { concurrencyKey: "a" });
        const waiting = await enqueue(store, once, {}, { concurrencyKey: "a" });
        const claim = (workerId: string) =>
          store.claim({ queue: once.queue, workerId, kinds: [once.kind], limit: 10 });
        expect(await claim("dead")).toHaveLength(1);
        expect(await claim("alive")).toEqual([]);
        clock.advance(120_000);
        await store.recoverStale(60_000);
        expect((await claim("alive")).map((job) => job.id)).toEqual([waiting.id]);
      }));

    test("dedupe: nothing is added while a job of the key waits (queued) or waits or runs (active)", () =>
      scenario(async ({ store }) => {
        const add = (dedupe: "queued" | "active") =>
          enqueue(store, noop, {}, { concurrencyKey: "a", dedupe });
        const together = await Promise.all(Array.from({ length: 8 }, () => add("queued")));
        expect(together.filter((result) => result.created)).toHaveLength(1);
        expect(new Set(together.map((result) => result.id)).size).toBe(1);
        const [job] = await store.claim({
          queue: noop.queue,
          workerId: "w",
          kinds: [noop.kind],
          limit: 1,
        });
        expect(await add("active")).toEqual({ id: job?.id as string, created: false });
        const next = await add("queued");
        expect(next.created).toBe(true);
        expect(await add("active")).toMatchObject({ created: false });
        await store.complete(job?.id as string, "w", { clearPayload: false });
        expect(await add("active")).toEqual({ id: next.id, created: false });
      }));

    test("order: priority first, then run_at; a future job waits for the clock", async () => {
      await scenario(async ({ clock, store }) => {
        const later = await put(
          store,
          noop,
          { n: 1 },
          { runAt: new Date(clock.now().getTime() + 5_000) },
        );
        const low = await put(store, noop, { n: 2 }, { priority: 5 });
        const high = await put(store, noop, { n: 3 }, { priority: -1 });
        const normal = await put(store, noop, { n: 4 });
        const claim = (limit: number) =>
          store.claim({ queue: "default", workerId: "w", kinds: [noop.kind], limit });
        const first = await claim(10);
        expect(first.map((job) => job.id).sort()).toEqual([low.id, high.id, normal.id].sort());
        expect(await claim(10)).toEqual([]);
        clock.advance(5_000);
        expect((await claim(10)).map((job) => job.id)).toEqual([later.id]);
      });
    });

    test("lease reclaim: an expired lease goes back (attempts left) or dead (single attempt), and the old owner cannot overwrite", async () => {
      await scenario(async ({ clock, store }) => {
        const retryable = await put(store, noop);
        const single = await put(
          store,
          defineJob({ kind: "conformance.single", schema: parsePayload, handler: async () => {} }),
        );
        const claimed = await store.claim({
          queue: "default",
          workerId: "a",
          kinds: [noop.kind, "conformance.single"],
          limit: 5,
        });
        expect(claimed.length).toBe(2);
        clock.advance(59_000);
        expect(await store.recoverStale(60_000)).toEqual([]);
        clock.advance(2_000);
        const recovered = await store.recoverStale(60_000);
        expect(recovered.map((job) => `${job.id}:${job.outcome}`).sort()).toEqual(
          [`${retryable.id}:requeued`, `${single.id}:dead`].sort(),
        );
        expect(await store.complete(retryable.id, "a", { clearPayload: false })).toBe(false);
        expect((await store.inspect(single.id))?.lastError).toBe("Error: lease_expired");
        const [again] = await store.claim({
          queue: "default",
          workerId: "b",
          kinds: [noop.kind],
          limit: 1,
        });
        expect(again?.id).toBe(retryable.id);
        expect(again?.attempts).toBe(2);
        expect(await store.complete(retryable.id, "b", { clearPayload: false })).toBe(true);
      });
    });

    test("declared attempts are the authority: a kind declared single-attempt is never requeued by the sweep, whatever the row says", async () => {
      await scenario(async ({ clock, store }) => {
        const once = defineJob({
          kind: "conformance.declared-once",
          schema: parsePayload,
          handler: async () => {},
        });
        const { id } = await store.enqueue({
          queue: "default",
          kind: once.kind,
          payload: {},
          maxAttempts: 5,
        });
        await store.claim({ queue: "default", workerId: "a", kinds: [once.kind], limit: 1 });
        clock.advance(61_000);
        expect(await store.recoverStale(60_000, [], { [once.kind]: 1 })).toEqual([
          { id, kind: once.kind, outcome: "dead" },
        ]);
        expect(await store.inspect(id)).toMatchObject({
          status: "failed",
          lastError: "Error: lease_expired",
        });
      });
    });

    test("declared attempts are the authority: a failing single-attempt kind dies at once even if its row allows more", async () => {
      await scenario(async ({ driver, store }) => {
        const once = defineJob({
          kind: "conformance.declared-once-fail",
          schema: parsePayload,
          handler: async () => {
            throw new Error("boom");
          },
        });
        const { id } = await store.enqueue({
          queue: "default",
          kind: once.kind,
          payload: {},
          maxAttempts: 5,
        });
        const worker = createWorker({ driver: driver(), jobs: [once], queues: { default: 1 } });
        await worker.processAvailable();
        expect(await store.inspect(id)).toMatchObject({
          status: "failed",
          attempts: 1,
          lastError: "Error: boom",
        });
        await worker.stop();
      });
    });

    test("heartbeat: renewing the lease keeps a job away from the sweep", async () => {
      await scenario(async ({ clock, store }) => {
        const { id } = await put(store, noop);
        await store.claim({ queue: "default", workerId: "a", kinds: [noop.kind], limit: 1 });
        clock.advance(40_000);
        expect(await store.renewLeases([id, "999999"], "a")).toEqual([id]);
        expect(await store.renewLeases([id], "intruder")).toEqual([]);
        clock.advance(40_000);
        expect(await store.recoverStale(60_000)).toEqual([]);
      });
    });

    test("backoff timing with a fake clock: each retry waits the declared delay, then the job dies after its last attempt", async () => {
      await scenario(async ({ clock, driver, store }) => {
        const flaky = defineJob({
          kind: "conformance.flaky",
          schema: parsePayload,
          attempts: 3,
          backoff: { baseMs: 1_000, maxMs: 60_000 },
          handler: async () => {
            throw new Error("boom");
          },
        });
        const { id } = await put(store, flaky);
        const worker = createWorker({
          driver: driver(),
          jobs: [flaky],
          queues: { default: 1 },
          random: () => 0.5,
        });
        const start = clock.now().getTime();
        expect(await worker.processAvailable()).toBe(1);
        let state = await store.inspect(id);
        expect(state?.status).toBe("queued");
        expect(state?.runAt.getTime()).toBe(start + 750); // 1000/2 + 0.5 * 1000/2
        clock.advance(749);
        expect(await worker.processAvailable()).toBe(0);
        clock.advance(1);
        expect(await worker.processAvailable()).toBe(1);
        state = await store.inspect(id);
        expect(state?.attempts).toBe(2);
        expect(state?.runAt.getTime()).toBe(start + 750 + 1_500); // 2000/2 + 0.5 * 2000/2
        clock.advance(1_500);
        expect(await worker.processAvailable()).toBe(1);
        state = await store.inspect(id);
        expect(state?.status).toBe("failed");
        expect(state?.attempts).toBe(3);
        expect(state?.lastError).toContain("boom");
        clock.advance(10 * 60_000);
        expect(await worker.processAvailable()).toBe(0);
        await worker.stop();
      });
    });

    test("single attempt: a failure is never retried automatically, whatever the error asks for", async () => {
      await scenario(async ({ clock, driver, store }) => {
        const paid = defineJob({
          kind: "conformance.paid",
          schema: parsePayload,
          handler: async () => {
            throw new RetryLaterError("slow down", 1_000);
          },
        });
        const { id } = await put(store, paid);
        const worker = createWorker({ driver: driver(), jobs: [paid], queues: { default: 1 } });
        await worker.processAvailable();
        clock.advance(24 * 3_600_000);
        expect(await worker.processAvailable()).toBe(0);
        expect(await store.inspect(id)).toMatchObject({ status: "failed", attempts: 1 });
        await worker.stop();
      });
    });

    test("retry later and permanent errors: the delay is honoured, a permanent error skips the remaining attempts", async () => {
      await scenario(async ({ clock, driver, store }) => {
        const retryLater = defineJob({
          kind: "conformance.later",
          schema: parsePayload,
          attempts: 2,
          handler: async ({ attempt }) => {
            if (attempt === 1) throw new RetryLaterError("rate limited", 42_000);
          },
        });
        const permanent = defineJob({
          kind: "conformance.permanent",
          schema: parsePayload,
          attempts: 5,
          handler: async () => {
            throw new PermanentJobError("bad address");
          },
        });
        const later = await put(store, retryLater);
        const never = await put(store, permanent);
        const worker = createWorker({
          driver: driver(),
          jobs: [retryLater, permanent],
          queues: { default: 2 },
        });
        const start = clock.now().getTime();
        await worker.processAvailable();
        expect((await store.inspect(later.id))?.runAt.getTime()).toBe(start + 42_000);
        expect(await store.inspect(never.id)).toMatchObject({ status: "failed", attempts: 1 });
        clock.advance(42_000);
        await worker.processAvailable();
        expect((await store.inspect(later.id))?.status).toBe("succeeded");
        await worker.stop();
      });
    });

    test("sensitive payload: wiped when the job finishes, succeeded or dead", async () => {
      await scenario(async ({ driver, store }) => {
        const ok = defineJob({
          kind: "conformance.secret.ok",
          schema: parsePayload,
          sensitivePayload: true,
          handler: async () => {},
        });
        const bad = defineJob({
          kind: "conformance.secret.bad",
          schema: parsePayload,
          sensitivePayload: true,
          handler: async () => {
            throw new Error("nope");
          },
        });
        const a = await put(store, ok, { secret: "token-a" });
        const b = await put(store, bad, { secret: "token-b" });
        const worker = createWorker({ driver: driver(), jobs: [ok, bad], queues: { default: 2 } });
        await worker.processAvailable();
        expect((await store.inspect(a.id))?.payload).toEqual({});
        expect((await store.inspect(b.id))?.payload).toEqual({});
        await worker.stop();
      });
    });

    test("sensitive payload: also wiped when the last attempt dies by lease expiry, kept while a retry may still need it", async () => {
      await scenario(async ({ clock, driver, store }) => {
        const once = defineJob({
          kind: "conformance.secret.once",
          schema: parsePayload,
          sensitivePayload: true,
          handler: async () => {},
        });
        const twice = defineJob({
          kind: "conformance.secret.twice",
          schema: parsePayload,
          sensitivePayload: true,
          attempts: 2,
          handler: async () => {},
        });
        const plain = defineJob({
          kind: "conformance.plain.once",
          schema: parsePayload,
          handler: async () => {},
        });
        const a = await put(store, once, { secret: "token-a" });
        const b = await put(store, twice, { secret: "token-b" });
        const c = await put(store, plain, { secret: "not-secret" });
        // A worker took them and crashed: the lease runs out and the sweep of another worker recovers them.
        await store.claim({
          queue: "default",
          workerId: "crashed",
          kinds: [once.kind, twice.kind, plain.kind],
          limit: 5,
        });
        clock.advance(61_000);
        const worker = createWorker({
          driver: driver(),
          jobs: [once, twice, plain],
          queues: { default: 1 },
        });
        await worker.sweep();
        expect(await store.inspect(a.id)).toMatchObject({
          status: "failed",
          lastError: "Error: lease_expired",
        });
        expect((await store.inspect(a.id))?.payload).toEqual({});
        expect(await store.inspect(b.id)).toMatchObject({
          status: "queued",
          payload: { secret: "token-b" },
        });
        expect(await store.inspect(c.id)).toMatchObject({
          status: "failed",
          payload: { secret: "not-secret" },
        });
        await worker.stop();
      });
    });

    test("retention, dead retry and unhandled kinds", async () => {
      await scenario(async ({ clock, driver, store }) => {
        const failing = defineJob({
          kind: "conformance.dead",
          schema: parsePayload,
          handler: async () => {
            throw new Error("x");
          },
        });
        const dead = await put(store, failing);
        const done = await put(store, noop);
        const worker = createWorker({
          driver: driver(),
          jobs: [failing, noop],
          queues: { default: 2 },
        });
        await worker.processAvailable();
        await put(
          store,
          defineJob({ kind: "conformance.newer", schema: parsePayload, handler: async () => {} }),
        );
        expect(await store.countUnhandled([failing.kind, noop.kind])).toEqual([
          { kind: "conformance.newer", queue: "default", count: 1 },
        ]);
        expect(await store.retryDead(dead.id)).toBe(true);
        expect(await store.inspect(dead.id)).toMatchObject({ status: "queued", attempts: 0 });
        expect(await store.retryDead(done.id)).toBe(false);
        clock.advance(8 * 86_400_000);
        expect(await store.purgeFinished({ succeededDays: 7, failedDays: 30 })).toBe(1);
        expect(await store.inspect(done.id)).toBeNull();
        await worker.stop();
      });
    });

    test("timeout: a handler that never returns is aborted and the job dies with job_timeout", async () => {
      await scenario(async ({ driver, store }) => {
        let aborted = false;
        const hang = defineJob({
          kind: "conformance.hang",
          schema: parsePayload,
          timeoutMs: 30,
          handler: ({ signal }) =>
            new Promise<void>(() => {
              signal.addEventListener("abort", () => (aborted = true));
            }),
        });
        const { id } = await put(store, hang);
        const worker = createWorker({ driver: driver(), jobs: [hang], queues: { default: 1 } });
        await worker.processAvailable();
        expect(aborted).toBe(true);
        expect(await store.inspect(id)).toMatchObject({
          status: "failed",
          lastError: "Error: job_timeout",
        });
        await worker.stop();
      });
    });

    test("queue isolation: a stuck queue never holds back another", async () => {
      await scenario(async ({ driver, store }) => {
        let release: () => void = () => {};
        const stuck = defineJob({
          kind: "conformance.stuck",
          queue: "external",
          schema: parsePayload,
          timeoutMs: 60_000,
          handler: () => new Promise<void>((resolve) => (release = resolve)),
        });
        let quick = 0;
        const fast = defineJob({
          kind: "conformance.fast",
          schema: parsePayload,
          handler: async () => void quick++,
        });
        await put(store, stuck);
        const worker = createWorker({
          driver: driver(),
          jobs: [stuck, fast],
          queues: { default: 2, external: 1 },
          timing: FAST,
        });
        await worker.start();
        await waitUntil(
          () => worker.stats().queues.find((q) => q.queue === "external")?.running === 1,
        );
        for (let index = 0; index < 5; index++) await put(store, fast);
        await waitUntil(() => quick === 5);
        expect(worker.stats().queues.find((q) => q.queue === "external")?.running).toBe(1);
        release();
        await worker.stop();
      });
    });

    test("graceful shutdown: running jobs drain; past the grace period retryable ones are released, single-attempt ones die", async () => {
      await scenario(async ({ driver, store }) => {
        let finished = false;
        const slow = defineJob({
          kind: "conformance.slow",
          schema: parsePayload,
          attempts: 2,
          handler: async () => {
            await Bun.sleep(100);
            finished = true;
          },
        });
        const drained = await put(store, slow);
        const first = createWorker({
          driver: driver(),
          jobs: [slow],
          queues: { default: 1 },
          timing: FAST,
        });
        await first.start();
        await waitUntil(() => first.stats().queues[0]?.running === 1);
        await first.stop(5_000);
        expect(finished).toBe(true);
        expect((await store.inspect(drained.id))?.status).toBe("succeeded");

        const retryable = defineJob({
          kind: "conformance.hang.retryable",
          schema: parsePayload,
          attempts: 3,
          handler: () => new Promise<void>(() => {}),
        });
        const once = defineJob({
          kind: "conformance.hang.once",
          schema: parsePayload,
          handler: () => new Promise<void>(() => {}),
        });
        const a = await put(store, retryable);
        const b = await put(store, once);
        const second = createWorker({
          driver: driver(),
          jobs: [retryable, once],
          queues: { default: 2 },
          timing: FAST,
        });
        await second.start();
        await waitUntil(() => second.stats().queues[0]?.running === 2);
        await second.stop(50);
        expect(await store.inspect(a.id)).toMatchObject({ status: "queued", attempts: 0 });
        expect(await store.inspect(b.id)).toMatchObject({
          status: "failed",
          lastError: "Error: interrupted_by_shutdown",
        });
      });
    });

    test("outcome hooks: typed result on success, retrying and dead reported after the state is stored; a throwing hook changes nothing", async () => {
      await scenario(async ({ clock, driver, store }) => {
        const outcomes: string[] = [];
        const job = defineJob<Payload, { sum: number }>({
          kind: "conformance.outcome",
          schema: parsePayload,
          attempts: 2,
          handler: async ({ payload, attempt }) => {
            if (payload.n === 0) throw new Error("always");
            if (attempt === 1 && payload.n === 1) throw new Error("once");
            return { sum: (payload.n as number) + 1 };
          },
          onOutcome: async (outcome) => {
            outcomes.push(
              outcome.status === "succeeded" ? `ok:${outcome.result.sum}` : outcome.status,
            );
            throw new Error("hook exploded");
          },
        });
        const ids = [
          await put(store, job, { n: 5 }),
          await put(store, job, { n: 1 }),
          await put(store, job, { n: 0 }),
        ];
        const worker = createWorker({ driver: driver(), jobs: [job], queues: { default: 1 } });
        await worker.processAvailable();
        clock.advance(10 * 60_000);
        await worker.processAvailable();
        expect(outcomes.sort()).toEqual(["dead", "ok:2", "ok:6", "retrying", "retrying"].sort());
        expect((await store.inspect(ids[0]!.id))?.status).toBe("succeeded");
        await worker.stop();
      });
    });
  });
}

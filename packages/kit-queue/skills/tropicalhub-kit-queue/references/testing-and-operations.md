# Testing and operating @tropicalhub/kit-queue

All recipes use `bun test`, the memory queue and a fake clock. No `sleep`, no real timers.

## Setup shared by the recipes

```ts
import { expect, test } from "bun:test";
import {
  createFakeClock,
  createMemoryQueue,
  createRecurringScheduler,
  createWorker,
  defineJob,
  defineRecurring,
  enqueue,
  PermanentJobError,
} from "@tropicalhub/kit-queue";

const parse = (value: unknown) => value as { n: number };

function harness(jobs: Parameters<typeof createWorker>[0]["jobs"]) {
  const clock = createFakeClock();
  const queue = createMemoryQueue({ clock });
  const worker = createWorker({
    driver: queue,
    jobs,
    queues: { default: 2 },
    clock,
    random: () => 0.5,
  });
  return { clock, queue, worker };
}
```

`random: () => 0.5` makes backoff jitter deterministic. `createWorker` needs the same `clock` as the queue.

## Retry then success

```ts
test("a flaky job succeeds on the second attempt", async () => {
  const flaky = defineJob({
    kind: "flaky.job",
    schema: parse,
    attempts: 3,
    backoff: { baseMs: 1_000, maxMs: 10_000 },
    handler: async ({ attempt }) => {
      if (attempt < 2) throw new Error("boom");
    },
  });
  const { clock, queue, worker } = harness([flaky]);
  const { id } = await enqueue(queue.store, flaky, { n: 1 });
  await worker.processAvailable();
  expect((await queue.store.inspect(id))?.status).toBe("queued"); // waiting out the backoff
  clock.advance(30_000);
  await worker.processAvailable();
  expect((await queue.store.inspect(id))?.status).toBe("succeeded");
});
```

## Single attempt and permanent errors end dead

```ts
test("attempts 1 and PermanentJobError never retry", async () => {
  const once = defineJob({
    kind: "once.job",
    schema: parse,
    handler: async () => {
      throw new Error("x");
    },
  });
  const never = defineJob({
    kind: "never.job",
    schema: parse,
    attempts: 5,
    handler: async () => {
      throw new PermanentJobError("bad data");
    },
  });
  const { queue, worker } = harness([once, never]);
  const a = await enqueue(queue.store, once, { n: 1 });
  const b = await enqueue(queue.store, never, { n: 1 });
  await worker.processAvailable();
  expect((await queue.store.inspect(a.id))?.status).toBe("failed");
  expect((await queue.store.inspect(b.id))?.status).toBe("failed");
});
```

## RetryLaterError picks the delay

Throw `new RetryLaterError("rate limited", 120_000)` in a job with `attempts > 1`; after `clock.advance(119_000)` it is still `queued`, after `clock.advance(2_000)` it runs again.

## Idempotent enqueue

```ts
test("the same key enqueues once", async () => {
  const job = defineJob({ kind: "idem.job", schema: parse, handler: async () => {} });
  const { queue } = harness([job]);
  const first = await enqueue(queue.store, job, { n: 1 }, { idempotencyKey: "k" });
  const second = await enqueue(queue.store, job, { n: 1 }, { idempotencyKey: "k" });
  expect([first.created, second.created, first.id === second.id]).toEqual([true, false, true]);
});
```

## Invalid payload never reaches the queue

`await expect(enqueue(queue.store, job, { n: "x" as never })).rejects.toThrow()` when `schema` throws for non-numbers.

## Recurring entries without waiting

```ts
test("a recurring entry enqueues one job per tick", async () => {
  const job = defineJob({ kind: "tick.job", schema: parse, handler: async () => {} });
  const { clock, queue } = harness([job]);
  const entry = defineRecurring({ name: "tick", job, everyMs: 60_000, payload: { n: 1 } });
  const scheduler = createRecurringScheduler({ store: queue.store, entries: [entry], clock });
  clock.advance(60_000);
  expect(await scheduler.fireDue()).toBe(1);
  expect(await scheduler.fireDue()).toBe(0); // same tick, nothing new
});
```

`fireDue()` returns how many jobs it created. Do not call `scheduler.start()` in tests.

## Outcomes

Pass `onOutcome` to `createWorker` (or `defineJob`) and push into an array; assert the sequence `retrying`, `succeeded` after advancing the clock.

## Mail and other jobs that call providers

Keep the provider a fake (for mail: `createFakeMailProvider()` from `@tropicalhub/kit-mail`), enqueue into `queue.store`, call `processAvailable()` and assert on the fake.

## Real Postgres in tests

These recipes need a throwaway database: they truncate `jobs`. Set `DATABASE_URL` to it (for example a `postgres:17-alpine` container started for the run) and run `bun test`. Never point it at a shared or real database.

```ts
// db.ts: shared by the Postgres tests
const raw = process.env.DATABASE_URL;
if (!raw) throw new Error("DATABASE_URL is required (a throwaway database)");
export const url: string = raw; // narrowed const: `as string` is not needed
export const sql = new Bun.SQL(url);

export async function resetJobs(): Promise<void> {
  await sql.unsafe(await Bun.file("node_modules/@tropicalhub/kit-queue/sql/queue.sql").text()); // idempotent, many statements
  await sql.unsafe("TRUNCATE jobs RESTART IDENTITY");
}
```

To keep a Postgres suite out of runs that have no database, check `process.env.DATABASE_URL` in the test file and pass `skip` where the helper takes it (`runQueueConformance`'s third argument).

Conformance of the Postgres driver (the `clock` option makes the store use the fake clock instead of the database clock; it is for tests only):

```ts
import { createPostgresDriver } from "@tropicalhub/kit-queue/postgres";
import { runQueueConformance } from "@tropicalhub/kit-queue/testing";
import { resetJobs, url } from "./db";

runQueueConformance("postgres", async (clock) => {
  await resetJobs();
  return { driver: () => createPostgresDriver({ url, clock }) };
});
```

### Retry on real Postgres with a fake clock

Give the same `clock` to the store, the driver and the worker, then `clock.advance(ms)` makes the backoff due. `createPostgresStore(db, { clock })` takes it as an option.

```ts
import { createFakeClock, createWorker, defineJob, enqueue } from "@tropicalhub/kit-queue";
import {
  createPostgresDriver,
  createPostgresStore,
  fromBunSql,
} from "@tropicalhub/kit-queue/postgres";
import { resetJobs, sql, url } from "./db";

test("a flaky job retries on Postgres", async () => {
  await resetJobs();
  const clock = createFakeClock();
  const flaky = defineJob({
    kind: "flaky.job",
    schema: parse,
    attempts: 3,
    backoff: { baseMs: 1_000, maxMs: 10_000 },
    handler: async ({ attempt }) => {
      if (attempt < 2) throw new Error("boom");
    },
  });
  const store = createPostgresStore(fromBunSql(sql), { clock });
  const worker = createWorker({
    driver: createPostgresDriver({ url, clock }),
    jobs: [flaky],
    queues: { default: 2 },
    clock,
    random: () => 0.5,
  });
  const { id } = await enqueue(store, flaky, { n: 1 });
  await worker.processAvailable();
  expect((await store.inspect(id))?.status).toBe("queued");
  clock.advance(30_000);
  await worker.processAvailable();
  expect((await store.inspect(id))?.status).toBe("succeeded");
  await worker.stop(); // closes the driver's pools
});
```

### Transactional enqueue: rollback leaves no job, commit leaves one

```ts
import { defineJob } from "@tropicalhub/kit-queue";
import { enqueueJob, fromBunSql } from "@tropicalhub/kit-queue/postgres";
import { resetJobs, sql } from "./db";

const ping = defineJob({ kind: "ping.job", schema: parse, handler: async () => {} });
const countJobs = async () => Number((await sql`SELECT count(*)::int AS n FROM jobs`)[0].n);

test("a rolled back transaction leaves no job", async () => {
  await resetJobs();
  await sql
    .begin(async (tx) => {
      await enqueueJob(fromBunSql(tx), ping, { n: 1 }); // the transaction's connection, not `sql`
      throw new Error("rollback");
    })
    .catch(() => {});
  expect(await countJobs()).toBe(0);
});

test("a committed transaction leaves the job", async () => {
  await resetJobs();
  await sql.begin(async (tx) => {
    await enqueueJob(fromBunSql(tx), ping, { n: 1 });
  });
  expect(await countJobs()).toBe(1);
});
```

The rollback test is the one that matters: replace `fromBunSql(tx)` with `fromBunSql(sql)` inside `begin` and it fails with a count of 1, because the job was written on another connection and survives the rollback.

## Operating a dead job

- Look: `await store.inspect(id)` shows `status`, `attempts`, `maxAttempts`, `lastError` (one line, no payload, no stack).
- Resend: `await store.retryDead(id)` returns the job to `queued` with attempts reset. Only do this when the work is safe to repeat. A job with `sensitivePayload` has no payload left after dying: enqueue it again.
- Unhandled kinds: a boot warning `queued_jobs_without_handler` lists kinds queued that this worker does not declare.

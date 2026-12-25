---
name: tropicalhub-kit-queue
description: Guides correct use of @tropicalhub/kit-queue, a declarative Postgres job queue for Bun (defineJob, enqueue, enqueueJob, createWorker, createPostgresDriver, defineRecurring, createMemoryQueue, createFakeClock, runQueueConformance). Use when the user asks for background jobs, a worker, a queue, retries or backoff, cron or recurring jobs, idempotent enqueue, enqueueing inside a database transaction, FOR UPDATE SKIP LOCKED, leases, dead jobs, PermanentJobError or RetryLaterError, a jobs table migration (sql/queue.sql), or when code imports @tropicalhub/kit-queue, @tropicalhub/kit-queue/postgres or @tropicalhub/kit-queue/testing. Also use to test jobs with the in-memory fake and a fake clock.
---

# @tropicalhub/kit-queue

Use this skill whenever code declares, enqueues, runs or tests background work with `@tropicalhub/kit-queue`. Runtime is Bun (the Postgres driver uses `Bun.SQL`). Zero dependencies.

## Mental model

- A feature is a declaration: `defineJob({ kind, queue, schema, handler, attempts, ... })`. Another job is another `defineJob`; another queue is a new name in `queues`; another schedule is a `defineRecurring`. Never edit the kit.
- The driver is swappable: `createPostgresDriver` in production, `createMemoryQueue` in tests (same semantics, driven by a clock). `runQueueConformance` proves a new driver.
- A worker drains named queues. Each queue has its own claim loop, its own concurrency and its own database pool, so a slow queue cannot starve `default`.
- Declarations are validated at boot and fail with the fix in the message (`QueueDeclarationError`). Treat a boot error as the answer, not as something to catch.

## Setup (one time per project)

1. Run the migration once, and again after upgrading the package: the file is `node_modules/@tropicalhub/kit-queue/sql/queue.sql` (idempotent, creates table `jobs`, indexes and the NOTIFY trigger). The package does not run it for you. Without `psql`, apply it from Bun with a `Bun.SQL` connection (the file holds many statements; `unsafe` accepts them in one call and a second run changes nothing):

```ts
await sql.unsafe(await Bun.file("node_modules/@tropicalhub/kit-queue/sql/queue.sql").text());
```

2. Declare jobs, then build one worker process.

```ts
// send-receipt.ts: the declaration only, so tests and the web process can import it without booting a worker
import { defineJob, PermanentJobError, RetryLaterError } from "@tropicalhub/kit-queue";

const parseReceipt = (value: unknown): { orderId: string } => {
  const input = value as { orderId?: unknown } | null;
  if (typeof input?.orderId !== "string") throw new Error("orderId must be a string");
  return { orderId: input.orderId };
};

export const sendReceipt = defineJob({
  kind: "receipt.send", // unique, ^[a-z][a-z0-9._:-]{0,99}$
  schema: parseReceipt, // function or { parse() } (zod works); must throw on invalid input
  attempts: 5, // default 1 = never retried automatically
  backoff: { baseMs: 1_000, maxMs: 60_000 },
  timeoutMs: 30_000, // default 5 minutes
  handler: async ({ payload, signal, attempt }) => {
    const response = await fetch(`https://example.com/receipts/${payload.orderId}`, { signal });
    if (response.status === 429)
      throw new RetryLaterError(
        "rate limited",
        Number(response.headers.get("retry-after") ?? 1) * 1000,
      );
    if (response.status === 422) throw new PermanentJobError("rejected by the provider");
    return { attempt };
  },
});
```

```ts
// worker.ts: the worker process
import { consoleLogger, createWorker } from "@tropicalhub/kit-queue";
import { createPostgresDriver } from "@tropicalhub/kit-queue/postgres";
import { sendReceipt } from "./send-receipt";

// exactOptionalPropertyTypes: `url` is `string`, not `string | undefined`. Narrow the env var into a `string` const first.
// An `if (!url) throw` on the variable itself does not carry into a `function` declaration (TS2379), so copy it as below.
const raw = process.env.DATABASE_URL;
if (!raw) throw new Error("DATABASE_URL is required");
const url: string = raw;

export const worker = createWorker({
  driver: createPostgresDriver({ url }),
  jobs: [sendReceipt],
  queues: { default: 4 }, // queue name -> concurrency
  retention: { succeededDays: 7, failedDays: 30 },
  log: consoleLogger,
  onError: (error, context) => console.error(context.phase, error), // ids only, never payloads
});
await worker.start();
process.on("SIGTERM", () => void worker.stop()); // drains, releases the rest, closes the driver
```

**Serialize work on one thing.** `enqueue(store, job, payload, { concurrencyKey: "order:42" })`: jobs with the same key never run together, on any number of workers; the others wait. With `dedupe: "queued"` nothing is added while one of the key already waits (right when the handler reads the latest state); with `dedupe: "active"` also while one runs (recovery of work that looks stuck). Do not build this with locks in the handler or by cramming a version into `idempotencyKey`. The lease bounds it: a job that outlives `timeoutMs` frees the key while its handler may still be running, so make effects idempotent.

Enqueue from anywhere (web process, script):

```ts
import { enqueue } from "@tropicalhub/kit-queue";
import { createPostgresStore, fromBunSql } from "@tropicalhub/kit-queue/postgres";
import { sendReceipt } from "./send-receipt";

const raw = process.env.DATABASE_URL;
if (!raw) throw new Error("DATABASE_URL is required");
const url: string = raw;
const sql = new Bun.SQL(url);
const store = createPostgresStore(fromBunSql(sql));
await enqueue(store, sendReceipt, { orderId: "1" }, { idempotencyKey: "receipt:1" });
```

## Patterns

### 1. Pick `attempts` by what the handler does

- External or paid call that must not run twice (charge, send, webhook): leave `attempts` at 1. A failure goes straight to the dead state (`failed`), and a crash or expired lease kills the job instead of repeating it.
- Safe to repeat (idempotent): set `attempts` above 1 and add `backoff`. The declaration is the authority: a kind declared with 1 attempt is never requeued, whatever the row says.
- `throw new PermanentJobError(msg)` skips remaining attempts. `throw new RetryLaterError(msg, delayMs)` picks the delay (a Retry-After); it only applies when attempts remain.

### 2. Enqueue idempotently

`idempotencyKey` is unique per queue (`queue, idempotency_key`). A second enqueue with the same key returns the first job's id with `created: false` and adds nothing. Derive the key from the business fact (`receipt:${orderId}`), never from a random value. Without a key every call creates a job.

### 3. Enqueue inside the transaction of the change

```ts
import { enqueueJob, fromBunSql } from "@tropicalhub/kit-queue/postgres";
import { sendReceipt } from "./send-receipt";

declare const sql: Bun.SQL; // from the block above
declare const orderId: string;

await sql.begin(async (tx) => {
  // ...write the order...
  await enqueueJob(fromBunSql(tx), sendReceipt, { orderId });
});
```

The job exists exactly when the transaction committed. Calling `enqueue(store, ...)` outside the transaction can enqueue work for a change that rolled back, or lose the job after commit.

### 4. Separate queues for slow or external work

Give a slow dependency its own queue and a small concurrency: `defineJob({ queue: "external", ... })` and `queues: { default: 4, external: 2 }`. The pool of each queue has `slots + 1` connections.

### 5. Recurring jobs

```ts
import { defineRecurring } from "@tropicalhub/kit-queue";
import { sendReceipt } from "./send-receipt";

defineRecurring({
  name: "nightly",
  job: sendReceipt,
  cron: "0 3 * * *",
  timeZone: "America/Sao_Paulo",
  payload: { orderId: "x" },
});
// or everyMs: 60_000 (integer >= 1000, aligned to the epoch)
```

Pass the entries in `createWorker({ recurring: [...] })`. Every process schedules the same entries and the tick idempotency key (`recurring:<name>:<instant>`) makes one job per tick across any number of instances. The job must also be in `jobs`. A tick missed while every worker was down is not replayed. A tick that could not be enqueued (the database was away) is tried again, with waits of 5 to 60 seconds, until the next one takes its place. `name` must be unique. `timeZone` defaults to UTC.

### 6. Typed outcomes and observability

`onOutcome` on `defineJob` (typed) or on `createWorker` (all jobs) receives `succeeded` (with `result`), `retrying` or `dead`. It runs after the state is stored, only if this worker still held the lease, and never fails the job. Log keys are fixed (`LOG_KEYS`); errors carry no payload and no stack. `worker.isHealthy()` and `worker.stats()` suit a health endpoint.

### 7. Sensitive payloads

`sensitivePayload: true` wipes the payload when the job reaches a final state (succeeded, failed or dead by expired lease). A requeued job keeps it, because the retry needs it. A wiped dead job cannot be retried by an operator: enqueue again.

### 8. Operate

`store.inspect(id)` returns status, attempts, `lastError`. `store.retryDead(id)` sends a dead job back with attempts reset. Statuses are `queued`, `running`, `succeeded`, `failed`.

## Pitfalls

- Handler `signal` aborts on timeout, lost lease and hard shutdown, but the kit cannot kill your code. Pass `signal` to `fetch` and other cancelable calls, or the handler keeps running after the job was marked failed or taken by another worker.
- A job whose lease expired (crash, hang, no heartbeat) with `attempts: 1` is marked dead. That is intentional: the work may have half happened.
- `createWorker` throws at boot for: duplicate `kind` across jobs, a drained queue with no declared job (usually a typo; set `allowEmptyQueues: true` only on purpose), `queues` empty or concurrency below 1, `timing.heartbeatMs` above half of `timing.leaseMs`, bad cron, unknown time zone, duplicate recurring name.
- A worker only claims kinds in its own `jobs`. A queued kind no worker handles just sits there; boot logs `queued_jobs_without_handler`. Deploy the worker with the new job before (or with) the code that enqueues it.
- Defaults: leaseMs 60 000, heartbeatMs 20 000, pollMs 5 000, sweepMs 30 000, purgeMs 3 600 000, shutdownGraceMs 25 000 (`timing` is partial). Without `retention` nothing is ever deleted, and idempotency keys live as long as the rows do.
- Shutdown: running jobs get the grace period, then are aborted. With `attempts > 1` they are released without spending an attempt; with `attempts: 1` they die as `interrupted_by_shutdown`. `stop()` closes the driver; build a new worker to run again.
- `processAvailable()` is for tests and one-shot scripts; do not call it while `start()` is running.
- Without LISTEN/NOTIFY (some poolers) the worker only polls every `pollMs`; it logs `listen_unavailable_polling_only` and keeps working. Use a direct connection for the system pool when low latency matters.
- The Postgres store compares times with the database clock. The `clock` option exists only for tests; never set it in production.
- The memory queue has no SQL: `context.db` throws unless `createMemoryQueue({ db })` is given.
- Priority is an integer, lower runs first. Retries use `computeBackoffMs` with jitter, so delays are not exact.
- Handler results (`R`) only reach `onOutcome`; nothing stores them.

## Test with the fake

```ts
import { createFakeClock, createMemoryQueue, createWorker, enqueue } from "@tropicalhub/kit-queue";
import { sendReceipt } from "./send-receipt"; // the job declared in the setup above

const clock = createFakeClock();
const queue = createMemoryQueue({ clock });
const worker = createWorker({ driver: queue, jobs: [sendReceipt], queues: { default: 1 }, clock });
const { id } = await enqueue(queue.store, sendReceipt, { orderId: "1" });
await worker.processAvailable(); // runs everything ready, no timers
clock.advance(60_000); // makes a backoff delay due
await worker.processAvailable();
console.log((await queue.store.inspect(id))?.status, (await queue.store.inspect(id))?.lastError);
```

Type names for test helpers, all exported from `@tropicalhub/kit-queue`: `Clock` (what `createWorker({ clock })` takes; `systemClock` is the real one), `FakeClock` (what `createFakeClock()` returns: adds `advance(ms)`), `QueueDriver` (what `createWorker({ driver })` takes), `MemoryQueue` (what `createMemoryQueue()` returns: a `QueueDriver` plus `.store`) and `QueueStore` (what `enqueue` and `inspect` live on: `queue.store`, or `createPostgresStore(...)` from `@tropicalhub/kit-queue/postgres`).

```ts
import {
  createFakeClock,
  createMemoryQueue,
  type FakeClock,
  type MemoryQueue,
  type QueueDriver,
  type QueueStore,
} from "@tropicalhub/kit-queue";

export function makeQueue(): {
  clock: FakeClock;
  queue: MemoryQueue;
  driver: QueueDriver;
  store: QueueStore;
} {
  const clock = createFakeClock();
  const queue = createMemoryQueue({ clock });
  return { clock, queue, driver: queue, store: queue.store };
}
```

The worker and the memory queue must share the same clock object, or `clock.advance` will not make a retry due when the test expects it.

Prove a custom driver with the conformance suite in a `bun test` file:

```ts
import { createMemoryQueue } from "@tropicalhub/kit-queue";
import { runQueueConformance } from "@tropicalhub/kit-queue/testing";
runQueueConformance("my-driver", async (clock) => {
  const queue = createMemoryQueue({ clock }); // replace with your driver on the same underlying store
  return { driver: () => queue };
});
```

See `references/testing-and-operations.md` for retry, timeout, recurring and shutdown test recipes and for running against real Postgres.

## Checklist

- [ ] `sql/queue.sql` applied to the target database.
- [ ] Every job has a `schema` that throws on bad input, a unique `kind`, and an `attempts` chosen on purpose.
- [ ] Anything non-repeatable keeps `attempts: 1`; anything repeatable is idempotent.
- [ ] Enqueue uses an `idempotencyKey` derived from a business fact, inside the transaction when a change is involved.
- [ ] Slow or external jobs are on their own queue; every drained queue has a declared job.
- [ ] Handler passes `signal` to cancelable calls.
- [ ] Worker has `retention`, `log`, `onError`, and SIGTERM calls `await worker.stop()`.
- [ ] `DATABASE_URL` is narrowed to a `string` const (`const raw = ...; if (!raw) throw ...; const url: string = raw;`) before `createPostgresDriver({ url })`, never `as string`.
- [ ] Tests use the memory queue, a fake clock and `processAvailable()`; no `sleep`.
- [ ] More detail: `node_modules/@tropicalhub/kit-queue/llms-full.txt` and `node_modules/@tropicalhub/kit-queue/README.md`.

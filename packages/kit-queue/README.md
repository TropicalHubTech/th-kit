<div align="center">

# 🚦 @tropicalhub/kit-queue

**A declarative Postgres job queue for Bun. Declare a job, start a worker, sleep well.**

[![npm version](https://img.shields.io/npm/v/@tropicalhub/kit-queue?style=flat-square&color=cb3837&logo=npm)](https://www.npmjs.com/package/@tropicalhub/kit-queue)
[![license: MIT](https://img.shields.io/npm/l/@tropicalhub/kit-queue?style=flat-square&color=blue)](https://www.npmjs.com/package/@tropicalhub/kit-queue)
[![bun](https://img.shields.io/badge/runtime-bun-f9f1e1?style=flat-square&logo=bun&logoColor=black)](https://bun.sh)
[![TypeScript](https://img.shields.io/badge/types-included-3178c6?style=flat-square&logo=typescript&logoColor=white)](https://www.npmjs.com/package/@tropicalhub/kit-queue)
[![zero dependencies](https://img.shields.io/badge/dependencies-0-brightgreen?style=flat-square)](https://www.npmjs.com/package/@tropicalhub/kit-queue)

</div>

---

## ✨ Why

- 🧾 **Declarative.** A job is one `defineJob` call. A second feature is a second declaration, and nothing in the kit gets edited.
- 🔒 **Safe by construction.** Claiming uses `FOR UPDATE SKIP LOCKED` in a single statement, state changes are guarded by "I still hold the lease", and a worker that lost its lease can never overwrite the new owner's result.
- 🔁 **Retries you can reason about.** Exponential backoff with jitter, `PermanentJobError` to give up, `RetryLaterError` to honor a Retry-After. `attempts: 1` (the default) means a job is never repeated on its own, not even after a crash.
- 🏊 **A pool per queue.** A slow external API can only exhaust its own connections. Your `default` queue keeps moving.
- ⏰ **Recurring jobs without duplicates.** Every instance schedules the same entries and idempotency keys make sure each tick runs at most once.
- 🧪 **Test without a database.** An in-memory driver with the same semantics, a fake clock, and a conformance suite for any driver you write.
- 🪶 **Zero dependencies.** Just Bun and Postgres.

## ⚡ Performance

Up to <!-- bench:queue.rows[workers=16].jobsPerSecond -->7,213 jobs per second claimed and completed on one Postgres 17, and <!-- bench:queue.rows[workers=4].p50Ms -->3 ms (p50) from enqueue to start.

| What                                                        | Measured                                                                                                                                                                     |
| ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Jobs per second, 1 / 4 / 16 worker processes (8 slots each) | <!-- bench:queue.rows[workers=1].jobsPerSecond -->1,710 / <!-- bench:queue.rows[workers=4].jobsPerSecond -->4,854 / <!-- bench:queue.rows[workers=16].jobsPerSecond -->7,213 |
| Enqueue to start, p50 / p99 (4 workers, 200 jobs/s)         | <!-- bench:queue.rows[workers=4].p50Ms -->3 ms / <!-- bench:queue.rows[workers=4].p99Ms -->4 ms                                                                              |
| Database round trips to claim a batch                       | one command (proven by a test)                                                                                                                                               |
| Size, core / Postgres (gzip)                                | <!-- bench:size.sizes.kit-queue.gzipBytes /1000 -->8.4 KB / <!-- bench:size.sizes.kit-queue/postgres.gzipBytes /1000 -->3.0 KB                                               |

Empty handler, database on the same machine: a real network adds its round trip, and completion still costs one command per job.

AMD Ryzen 5 4500 (12 threads), 32 GB, Bun 1.4.5, Linux; median of 3 runs on a machine checked for foreign load. Reproduce with `bun run bench:queue` in the repository. Method and limitations: [docs/performance.md](https://github.com/TropicalHubTech/th-kit/blob/main/docs/performance.md).

## 📦 Install

```bash
bun add @tropicalhub/kit-queue
```

```bash
npm install @tropicalhub/kit-queue
pnpm add @tropicalhub/kit-queue
```

> 🧰 The Postgres driver uses Bun's built-in SQL client, so run your worker on Bun.

Create the table once. The migration ships inside the package and is idempotent:

```bash
psql "$DATABASE_URL" -f node_modules/@tropicalhub/kit-queue/sql/queue.sql
```

## 🚀 Quick start

Declare a job, enqueue it, and let a worker run it. This example uses the in-memory driver, so it runs anywhere with no database:

```ts
import { createMemoryQueue, createWorker, defineJob, enqueue } from "@tropicalhub/kit-queue";

type Receipt = { orderId: string };

const sendReceipt = defineJob({
  kind: "receipt.send",
  // Any function that throws on bad input (or a zod-style object with parse()).
  schema: (value: unknown): Receipt => {
    const input = value as Partial<Receipt> | null;
    if (typeof input?.orderId !== "string") throw new Error("orderId must be a string");
    return { orderId: input.orderId };
  },
  attempts: 3,
  handler: async ({ payload }) => {
    console.log(`Sending receipt for ${payload.orderId}`);
  },
});

const driver = createMemoryQueue();
const worker = createWorker({ driver, jobs: [sendReceipt], queues: { default: 2 } });

await enqueue(driver.store, sendReceipt, { orderId: "A-1001" });
await worker.processAvailable(); // runs everything that is ready, no timers
await worker.stop();
```

In production, swap the driver for Postgres and call `worker.start()`:

```ts
import { createWorker } from "@tropicalhub/kit-queue";
import { createPostgresDriver } from "@tropicalhub/kit-queue/postgres";

const worker = createWorker({
  driver: createPostgresDriver({ url: process.env.DATABASE_URL! }),
  jobs: [sendReceipt],
  queues: { default: 4 },
});

await worker.start();
process.on("SIGTERM", () => worker.stop()); // drains running jobs, releases the rest
```

## 🧭 Core concepts

### 🧾 Declaring a job

Declarations are validated when your process boots, not at the first run. A bad `kind`, `attempts`, `backoff`, or a missing schema throws a `QueueDeclarationError` that says how to fix it.

```ts
import { defineJob } from "@tropicalhub/kit-queue";

const buildReport = defineJob({
  kind: "report.build", // unique, a-z 0-9 . : _ -
  queue: "default", // each queue has its own claim loop and pool
  schema: (value: unknown) => value as { month: string },
  attempts: 5, // 1 (default) means never repeated on its own
  backoff: { baseMs: 1_000, maxMs: 60_000 },
  timeoutMs: 30_000, // `signal` is aborted after this
  sensitivePayload: false, // true wipes the payload once the job is final
  handler: async ({ payload, signal, attempt, db }) => {
    // Pass `signal` to fetch so timeouts and shutdowns cancel the work.
    return { month: payload.month, attempt };
  },
  onOutcome: (outcome) => {
    // outcome.status is "succeeded" (with result), "retrying" or "dead"
  },
});
```

| Option             | Default        | What it does                                                  |
| ------------------ | -------------- | ------------------------------------------------------------- |
| `kind`             | required       | Unique job name stored with every row                         |
| `queue`            | `"default"`    | Which queue (own loop, own pool) runs it                      |
| `schema`           | required       | Validates at enqueue and again before the handler runs        |
| `attempts`         | `1`            | Max attempts. More than 1 declares the handler safe to repeat |
| `backoff`          | `1s` to `5min` | Delay before attempt 2, doubling up to `maxMs`, with jitter   |
| `timeoutMs`        | `5 min`        | The handler's `signal` aborts after this                      |
| `sensitivePayload` | `false`        | Wipe the payload when the job reaches a final state           |
| `onOutcome`        | none           | Typed result after the state was stored                       |

### 🧯 Failing on purpose

```ts
import { PermanentJobError, RetryLaterError } from "@tropicalhub/kit-queue";

// Inside a handler:
throw new PermanentJobError("address rejected"); // skips the remaining attempts
throw new RetryLaterError("rate limited", 30_000); // retry no sooner than 30s (a Retry-After)
```

> 💳 For a paid or external call that must never run twice, keep `attempts: 1`. A failure goes straight to the dead state, and an expired lease kills the job too, because part of the work may already have happened.

### 📬 Enqueueing

```ts
import { enqueue } from "@tropicalhub/kit-queue";

await enqueue(
  store,
  sendReceipt,
  { orderId: "A-1001" },
  {
    idempotencyKey: "receipt:A-1001", // same key on the same queue never enqueues twice
    concurrencyKey: "order:A-1001", // at most one job of this key runs at a time, across every worker
    runAt: new Date(Date.now() + 60_000), // not before this time
    priority: 0, // lower runs first
  },
);
```

A payload that does not pass the schema never reaches the table.

**One at a time.** Jobs that share a `concurrencyKey` never run together, whatever the number of workers: the others wait. Add `dedupe: "queued"` when the handler reads the latest state (one waiting job covers every change made before it starts), or `dedupe: "active"` to add nothing while one waits or runs. A dead worker's job holds its key until the lease sweep. Keep few jobs waiting per key: a claim walks past the blocked ones. Upgrading from 0.2: run `sql/queue.sql` again (it adds the column and indexes), then replace every worker, and only then enqueue with a `concurrencyKey`: a 0.2 worker cannot claim anything while two jobs of one key collide.

**Transactional enqueue.** The job exists exactly when your change committed:

```ts
import { enqueueJob, fromBunSql } from "@tropicalhub/kit-queue/postgres";

await sql.begin(async (tx) => {
  await tx`UPDATE orders SET status = 'paid' WHERE id = ${orderId}`;
  await enqueueJob(fromBunSql(tx), sendReceipt, { orderId });
});
```

### 🏃 The worker

```ts
import { consoleLogger, createWorker, defineRecurring } from "@tropicalhub/kit-queue";
import { createPostgresDriver } from "@tropicalhub/kit-queue/postgres";

const worker = createWorker({
  driver: createPostgresDriver({ url: process.env.DATABASE_URL! }), // a pool per queue
  jobs: [sendReceipt, buildReport],
  queues: { default: 4, external: 2 }, // concurrency per queue
  recurring: [
    defineRecurring({
      name: "nightly-report",
      job: buildReport,
      cron: "0 3 * * *",
      timeZone: "America/Sao_Paulo",
      payload: { month: "current" },
    }),
  ],
  retention: { succeededDays: 7, failedDays: 30 },
  log: consoleLogger,
  onError: (error, { phase, queue }) => console.error(phase, queue, error),
});

await worker.start();
```

Things the worker catches at boot, with a message that names the fix: a duplicate `kind`, a drained queue with no job (usually a typo), a `heartbeatMs` above half of the lease, an invalid cron expression, or an unknown time zone.

<details>
<summary><b>🛠️ Worker methods</b></summary>

| Method               | What it does                                                            |
| -------------------- | ----------------------------------------------------------------------- |
| `start()`            | Starts the claim loops, lease recovery, retention and recurring ticks   |
| `stop(graceMs?)`     | Stops claiming, drains running jobs, releases the rest, closes driver   |
| `processAvailable()` | Runs everything claimable now and returns how many ran (tests, scripts) |
| `sweep()`            | Runs lease recovery now                                                 |
| `purge()`            | Runs the retention purge now and returns how many jobs were deleted     |
| `stats()`            | Per-queue runner stats                                                  |
| `isHealthy()`        | Health check for your probes                                            |

</details>

### ⏰ Recurring jobs

`defineRecurring({ name, job, cron | everyMs, timeZone, payload })`. Give exactly one of `cron` (five fields, evaluated in `timeZone`) or `everyMs` (at least one second, aligned to the epoch).

Every process schedules the same entries. The idempotency key is the name plus the exact tick time, so at most one job per tick wins across any number of instances. A tick missed while every instance was down is not replayed. A tick that could not be enqueued (the database was away) is tried again, with waits of 5 to 60 seconds, until the next one takes its place.

### 🔭 Observability

Log keys are a fixed set (`LOG_KEYS`): `job_succeeded`, `job_retry_scheduled`, `job_dead`, `lease_lost`, `lease_recovered`, `claim_failed` and more, always with fields from a closed list (`workerId`, `jobId`, `kind`, `queue`, `attempt`, `durationMs`, ...). Errors never carry the payload or a stack trace.

`onOutcome` (per job or on the worker) runs after the state was stored, only if this worker still held the lease, and never takes the job down.

## 🧪 Testing and fakes

```ts
import { createFakeClock, createMemoryQueue, createWorker, enqueue } from "@tropicalhub/kit-queue";

const clock = createFakeClock();
const driver = createMemoryQueue({ clock });
const worker = createWorker({ driver, jobs: [sendReceipt], queues: { default: 1 }, clock });

await enqueue(driver.store, sendReceipt, { orderId: "A-1" });
await worker.processAvailable();
```

`createFakeClock()` moves time by hand, so backoff and recurring ticks are deterministic. `createMemoryQueue` shares one store between every worker of a test, so several workers contend the way several processes do.

Writing your own driver? Prove it with the conformance suite:

```ts
import { createMemoryQueue } from "@tropicalhub/kit-queue";
import { runQueueConformance } from "@tropicalhub/kit-queue/testing";

runQueueConformance("my-driver", async (clock) => {
  const queue = createMemoryQueue({ clock }); // replace with your driver
  return { driver: () => queue };
});
```

It checks claim exclusivity under concurrency, no double execution, idempotency, ordering, expired lease recovery, heartbeats, backoff with a fake clock, single attempt, retention, timeouts, queue isolation and shutdown.

## 🧩 Entry points

| Import                            | What is inside                                                                   |
| --------------------------------- | -------------------------------------------------------------------------------- |
| `@tropicalhub/kit-queue`          | `defineJob`, `enqueue`, `createWorker`, `defineRecurring`, memory driver, errors |
| `@tropicalhub/kit-queue/postgres` | `createPostgresDriver`, `createPostgresStore`, `enqueueJob`, `fromBunSql`        |
| `@tropicalhub/kit-queue/testing`  | `runQueueConformance`                                                            |

## 🤝 Pairs well with

- 📧 [`@tropicalhub/kit-mail`](https://www.npmjs.com/package/@tropicalhub/kit-mail) sends e-mail as a queue job, with suppression and unsubscribe headers.
- 🤖 [`@tropicalhub/kit-ai`](https://www.npmjs.com/package/@tropicalhub/kit-ai) for declarative AI assistants with a tool-use loop.
- 📡 [`@tropicalhub/kit-realtime`](https://www.npmjs.com/package/@tropicalhub/kit-realtime) to push job outcomes to browsers.
- 🛠️ [`@tropicalhub/kit-tools`](https://www.npmjs.com/package/@tropicalhub/kit-tools) for shared tool declarations.

## 🤖 For AI agents

This package ships its own agent skill, plus `llms.txt`, `llms-full.txt` and `AGENTS.md`, so coding agents (Claude Code, Cursor, Codex and others) can use it correctly. Install the skills of every `@tropicalhub` package found in your `node_modules`:

```sh
bunx @tropicalhub/skills install
```

The command copies the `skills/` folder of each installed package into your agent's skills directory. The skill for this package is `tropicalhub-kit-queue`; it covers setup, the right patterns, common pitfalls and how to test. Without the command, point the agent at `node_modules/@tropicalhub/kit-queue/llms-full.txt`.

MIT © Tropical Hub

# @tropicalhub/kit-queue

A declarative Postgres job queue: `defineJob` + a registry validated at startup, claiming with `FOR UPDATE SKIP LOCKED` in a single command, a lease with a heartbeat, exponential backoff with jitter, a pool per queue, recurring jobs that do not duplicate across instances, an in-memory driver and a conformance suite. Zero dependencies.

## Declaring a job

```ts
const sendReceipt = defineJob({
  kind: "receipt.send", // unique, `a-z0-9.:_-`
  queue: "default", // queue with its own loop and pool
  schema: parseReceipt, // a function or an object with parse(); validates at enqueue and before running
  attempts: 5, // 1 (default) = never retried on its own
  backoff: { baseMs: 1_000, maxMs: 60_000 },
  timeoutMs: 30_000,
  sensitivePayload: true, // payload wiped when it reaches a final state
  handler: async ({ payload, signal, db, attempt }) => {
    /* ... */
  },
  onOutcome: (outcome) => {
    /* succeeded (with result) | retrying | dead */
  },
});
```

A paid or external call that must not run twice: leave `attempts` at 1. A failure goes straight to the dead state (`failed`) and an expired lease also kills the job, because part of the work may already have happened. Declaring more than one attempt declares the handler safe to repeat. `PermanentJobError` skips the remaining attempts; `RetryLaterError(msg, delayMs)` chooses the delay (a Retry-After).

## Enqueueing

```ts
await enqueue(
  store,
  sendReceipt,
  { orderId },
  { idempotencyKey: `receipt:${orderId}`, runAt, priority, concurrencyKey: `order:${orderId}` },
);
// inside the transaction of the change: the job exists exactly when it committed
await sql.begin(async (tx) => {
  /* ... */ await enqueueJob(fromBunSql(tx), sendReceipt, { orderId });
});
```

The same key on the same queue never enqueues twice. A payload that fails the schema never reaches the table.

## Running the worker

```ts
const worker = createWorker({
  driver: createPostgresDriver({ url: DATABASE_URL }), // one pool per queue (concurrency + 1) and one for the system
  jobs: [sendReceipt, buildReport],
  queues: { default: 4, external: 2 }, // a slow queue never takes a connection from default
  recurring: [
    defineRecurring({
      name: "nightly",
      job: buildReport,
      cron: "0 3 * * *",
      timeZone: "America/Sao_Paulo",
      payload: {},
    }),
  ],
  retention: { succeededDays: 7, failedDays: 30 },
  log: consoleLogger,
  onOutcome,
  onError,
});
await worker.start(); // SIGTERM: await worker.stop() (drains, then releases what is left)
```

Migration: `sql/queue.sql` (idempotent; run it again after upgrading: 0.3 adds the `concurrency_key` column, its indexes and the dedupe function; replace every worker before any producer enqueues with a key, because a 0.2 worker cannot claim past a keyed collision). A registry with a duplicate `kind`, a drained queue with no job, `heartbeatMs` greater than half the lease, an invalid cron or an unknown time zone all fail at startup with a message telling you the fix.

## One at a time per key

`concurrencyKey` on a job: at most one job of a queue with that key is running, across every worker and process; the others stay queued. `claim` skips busy keys and takes only the first waiting job of each; a partial unique index refuses the rare claim that raced it (the store claims again). `dedupe: "queued"` adds nothing while a job of the key waits, `dedupe: "active"` also while one runs; both return the existing id with `created: false` (on Postgres through `enqueue_job_deduped`, exact under concurrent callers). `dedupe` without `concurrencyKey` is a `QueueDeclarationError`. A dead worker's job holds its key until the lease sweep. A claim walks past blocked jobs, so keep few waiting per key.

## Recurring jobs

`defineRecurring({ name, job, cron | everyMs, timeZone, payload })`. Every process schedules the same entries; the idempotency key is the name plus the exact instant of the tick, so one enqueue per tick wins across any number of instances (at most once per tick). A tick missed while everyone was down is not re-run. A tick that could not be enqueued (the database was away) is tried again, with waits of 5 to 60 seconds, until the next one takes its place.

## Observability

Fixed log keys (`LOG_KEYS`): `job_succeeded`, `job_retry_scheduled`, `job_dead`, `lease_lost`, `lease_recovered`, `claim_failed` and the rest, always with fields from the set `workerId, jobId, kind, queue, attempt, durationMs, delayMs, error, permanent, outcome, count, name`. An error never carries the payload or the stack. `onOutcome` (per job, typed, or the worker's) runs after the state is written, only if this worker still held the lease, and never brings the job down.

## Testing

`createMemoryQueue({ clock })` is the fake driver with the same semantics; `createFakeClock()` moves time by hand. `worker.processAvailable()` runs everything that is ready without timers. `runQueueConformance(name, setup)` (`@tropicalhub/kit-queue/testing`) proves on a new driver: claim exclusivity under concurrency, no double execution, idempotency, ordering, claiming an expired lease, one running job per concurrency key, dedupe, the heartbeat, backoff with a fake clock, a single attempt, retention, timeout, isolation between queues and shutdown.

## For AI agents

The package ships its own agent skill in `skills/tropicalhub-kit-queue/SKILL.md` (with `references/`), plus `llms.txt`, `llms-full.txt` and this `AGENTS.md`. Install the skills of every `@tropicalhub` package present in `node_modules` with `bunx @tropicalhub/skills install`: the command copies the `skills/` folder of each installed package into the agent's skills directory. Without the command, point the agent at `node_modules/@tropicalhub/kit-queue/llms-full.txt`. The skill covers the mental model, the minimal setup, the right patterns, the pitfalls and how to test with the fake.

## The second feature

Another job is another `defineJob`; another queue is just a new name in `queues`; another routine is a `defineRecurring`. Nothing in the kit is edited.

## Exports reference

<!-- exports:start (generated by `bun run docs:agents`, do not edit) -->

### `@tropicalhub/kit-queue`

- `interface BackoffPolicy`
- `interface Clock`
- `function computeBackoffMs(`: Exponential backoff with "equal jitter": half the delay is fixed, half random, so a burst of failures (a provider outage) does not come back as one synchronized wave.
- `const consoleLogger: QueueLogger`: One JSON line per event on the console.
- `function createFakeClock(start: Date`
- `function createJobRegistry(jobs: readonly JobDefinition<unknown, unknown>[]): JobRegistry`: The set of jobs a process handles.
- `function createMemoryQueue(options:`: The fake driver: same semantics as Postgres (guarded state changes, idempotency, leases), in memory, driven by a clock.
- `function createRecurringScheduler(options:`: Every process schedules the same entries.
- `function createWorker(options: WorkerOptions): Worker`: Builds a worker.
- `interface CronSchedule`
- `type Dedupe`
- `const DEFAULT_BACKOFF: BackoffPolicy`
- `const DEFAULT_QUEUE`
- `const DEFAULT_TIMEOUT_MS`
- `const DEFAULT_TIMING: Timing`
- `function defineJob<P, R`: Declares a job.
- `function defineRecurring<P>(spec: RecurringSpec<P>): RecurringDefinition<P>`: Declares a recurring job.
- `async function enqueue<P>(`: Puts a job in the queue.
- `interface EnqueueOptions`
- `interface EnqueueResult`
- `interface FakeClock extends Clock`: A clock the test moves by hand.
- `interface JobContext<P>`
- `interface JobDefinition<P`
- `interface JobInspection extends JobRecord`
- `type JobOutcome<P, R>`: What happened to a job, reported after the state was stored (and only if this worker still held the lease).
- `interface JobRecord`
- `interface JobRegistry`
- `interface JobSpec<P, R>`
- `type JobStatus`
- `const LOG_KEYS`: The only log keys the queue emits.
- `type LogFields`
- `type LogKey`
- `interface MemoryQueue extends QueueDriver`
- `interface NewJob`
- `function nextCronTime(schedule: CronSchedule | string, after: Date, timeZone`: The first fire time strictly after `after`, on a minute boundary, in `timeZone` (default UTC).
- `function parseCron(expression: string): CronSchedule`
- `type PayloadSchema<P>`: A zod-style object with `parse`, or a plain function.
- `class PermanentJobError extends Error`: The job can never succeed by trying again (bad data, a rejected address): it goes straight to the dead state.
- `const QUEUE_GUARANTEES: readonly string[]`: What this version of the queue does, by name, for a consumer that cannot work without it: an app publishing a new version while the previous one still runs jobs checks for these before it lets two copies overlap.
- `interface QueueConnection`
- `class QueueDeclarationError extends Error`: A wrong declaration, found at boot.
- `interface QueueDriver`: Where jobs live.
- `interface QueueLogger`
- `interface QueueStore`: Every state change is guarded by "I still hold the lease" (`locked_by = me AND status = 'running'`): a worker whose lease was lost can never overwrite the new owner's result.
- `interface RecoveredJob`
- `interface RecurringDefinition<P`
- `interface RecurringScheduler`
- `interface RecurringSpec<P>`
- `class RetryLaterError extends Error`: Try again, but not before this delay (a provider's Retry-After).
- `interface RunnerStats`
- `function safeErrorMessage(error: unknown): string`: One line, bounded, no stack, no cause chain and no control characters (Postgres refuses a NUL in a text): safe for a `last_error` column and for logs.
- `const silentLogger: QueueLogger`
- `interface SqlRunner`: The smallest SQL surface the queue needs.
- `const systemClock: Clock`
- `interface Timing`
- `interface Worker`
- `interface WorkerOptions`

### `@tropicalhub/kit-queue/postgres`

- `function createPostgresDriver(options: PostgresDriverOptions): QueueDriver`: One pool per queue, sized `slots + 1` (the heartbeat and the final state update never wait behind the handlers' own queries), and one system pool.
- `function createPostgresStore(db: SqlRunner, options: PostgresStoreOptions`
- `const enqueueJob`: Enqueues through any SQL runner, typically a transaction, so the job exists exactly when the caller's change committed: `await sql.begin(async (tx) => { ...; await enqueueJob(fromBunSql(tx), sendReceipt, { orderId }); })
- `const fromBunSql`: Adapts a Bun `SQL` pool or transaction (`sql.begin(async (tx) => ...)`).
- `interface PostgresClient extends SqlRunner`
- `interface PostgresDriverOptions`
- `interface PostgresStoreOptions`

### `@tropicalhub/kit-queue/testing`

- `interface QueueConformanceSetup`
- `function runQueueConformance(`

<!-- exports:end -->

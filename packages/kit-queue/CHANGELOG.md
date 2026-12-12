# @tropicalhub/kit-queue

## 0.3.0

### Minor Changes

- 28bdf3b: `concurrencyKey`: at most one job of a queue with the same key runs at a time, across every worker; `dedupe: "queued" | "active"` adds nothing while such a job waits (or runs). Migration, in this order: run `sql/queue.sql` again (it adds `jobs.concurrency_key`, two partial indexes and `enqueue_job_deduped`), replace every worker, and only then enqueue with a key. A 0.2 worker does not know the key: with one job of a key running and another waiting, its claim hits the unique index and takes nothing until the step ends. A custom `QueueStore` must honour both to pass `runQueueConformance`, and `JobInspection` gains `concurrencyKey`.

## 0.2.4

### Patch Changes

- 4a84d75: The `AGENTS.md` guide shipped in each package, and the `llms.txt` and `llms-full.txt` generated from it, are now written in English, like the rest of the published text.
- c7ecb73: README: a Performance section with measured numbers (throughput, latency or per-call overhead, and gzip size), the machine, the command to reproduce and the limits of each number.

## 0.2.3

### Patch Changes

- more precise skills and docs

## 0.2.2

### Patch Changes

- Ship agent skills inside the package (`skills/<name>/SKILL.md`, installed by `bunx th-skills install` from `@tropicalhub/skills`) and add a "For AI agents" section to the README.
- More precise skills: examples import modules without the `.ts` extension, show where each import comes from, and cover the test setup (DOM, shared fake clock, invalid output, replay).

## 0.2.1

### Patch Changes

- New README and metadata

## 0.2.0

### Minor Changes

- Gaps found while adopting the kit in a real project.

  - `createWorker({ allowEmptyQueues })` lets a worker drain a queue that has no declared job.
  - The declared job definition is the authority for retries: the executor and `recoverStale` use `definition.attempts`, so a job type without `retry` is a single attempt even if its row says more. `QueueStore.recoverStale(leaseMs, sensitiveKinds?, attemptLimits?)` takes the optional third argument (a map of kind to declared attempts); the worker sweep passes it.
  - `createRecurringScheduler({ onError })` reports enqueue failures with the entry name, kind and queue (the worker routes it to its own `onError` as phase `cron`).
  - `last_error` has one form, `Name: message`: shutdown, `no_handler` and lease expiry now read `Error: interrupted_by_shutdown`, `Error: no_handler`, `Error: lease_expired`.

  Migration notes (behavior changes):

  - Code that matches `last_error` for those three reasons must expect the `Error: ` prefix; remove any shim that added it.
  - A job type declared with fewer attempts than its row's `max_attempts` now stops retrying and is no longer requeued by the sweep. Remove workarounds that clamped `max_attempts` in the database.
  - Custom `QueueStore` implementations: `recoverStale` accepts an optional third argument.

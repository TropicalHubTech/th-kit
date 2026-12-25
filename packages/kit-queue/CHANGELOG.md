# @tropicalhub/kit-queue

## 0.3.3

### Patch Changes

- 9d6b95a: Fixed: a cron schedule for midnight skipped the midnight after the day daylight saving starts (`0 0 * * 1` in New York missed the Monday after the change). A recurring tick whose enqueue failed because the database was away was lost until the next interval, a whole day for a daily job: it is now tried again, 5 seconds later and then with longer waits up to a minute, and the tick's idempotency key keeps it to one job.

## 0.3.2

### Patch Changes

- 8feb4fd: Fixed: a worker asked to stop stopped renewing its leases at once, so a job that took longer than the lease to drain was recovered by another worker and ran a second time. Leases are now renewed until the running jobs end. The ticks of one recurring entry also share a concurrency key: a tick that outlasts its interval is never joined by the next one, on any worker (several workers, or two versions of an app overlapping during a deploy), and only one tick waits behind it. `QUEUE_GUARANTEES` names both, for a consumer to check before it overlaps two versions.

## 0.3.1

### Patch Changes

- 69450a1: Fixed: in a time zone whose clocks go back, a schedule with chosen hours (`30 1 * * *`) fired in both passes of the repeated hour, so the job ran twice that night. It now fires in the first one only; a schedule for every hour still fires in both. Time zones without daylight saving are not affected.
- 14d42b1: Fixed: an error message with a NUL character (text that came from a file or another system) could not be written to `last_error`, so the job stayed running until its lease expired and then ran again or died as `lease_expired`. `safeErrorMessage` now replaces control characters and repairs an emoji cut in half.
- fa6fa3c: Fixed: an `onError` that threw ended the claim loop of its queue (or crashed the process with an unhandled rejection) while the worker still said it was healthy, and a job's own `onOutcome` that threw kept the worker's `onOutcome` from being called. Each hook now fails alone; a broken `onError` is logged as `error_hook_failed`. A retention purge that fails also reaches `onError` (phase `purge`), as the option always promised.
- 40d25ad: Fixed: `timeoutMs: Infinity`, or anything above about 24.8 days, aborted the job after a millisecond with `job_timeout`, because a timer cannot hold it. It is now capped at that length.
- f5678cd: Fixed: `new RetryLaterError(message, NaN)` (what `Number()` gives for a Retry-After sent as a date) produced a run time that is not a date: the retry could not be stored and the job stayed running until its lease expired. A delay that is not a finite number now falls back to the job's declared backoff.
- 62e3dc7: Fixed: when the database failed for a moment right after a handler succeeded, the job was treated as if the handler had failed: a job with attempts left ran again, and a single-attempt one was marked dead (and reported as `dead` to `onOutcome`) although its work was done. Storing the success is now tried again for about a second; if the database stays down the row is left running for the lease sweep, and no failure of the handler is reported.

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

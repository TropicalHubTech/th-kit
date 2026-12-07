# @tropicalhubtech/kit-queue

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

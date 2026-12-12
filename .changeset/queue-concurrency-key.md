---
"@tropicalhub/kit-queue": minor
---

`concurrencyKey`: at most one job of a queue with the same key runs at a time, across every worker; `dedupe: "queued" | "active"` adds nothing while such a job waits (or runs). Migration, in this order: run `sql/queue.sql` again (it adds `jobs.concurrency_key`, two partial indexes and `enqueue_job_deduped`), replace every worker, and only then enqueue with a key. A 0.2 worker does not know the key: with one job of a key running and another waiting, its claim hits the unique index and takes nothing until the step ends. A custom `QueueStore` must honour both to pass `runQueueConformance`, and `JobInspection` gains `concurrencyKey`.

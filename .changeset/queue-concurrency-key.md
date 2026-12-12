---
"@tropicalhub/kit-queue": minor
---

`concurrencyKey`: at most one job of a queue with the same key runs at a time, across every worker; `dedupe: "queued" | "active"` adds nothing while such a job waits (or runs). Migration: run `sql/queue.sql` again before the new code claims jobs (it adds `jobs.concurrency_key`, two partial indexes and `enqueue_job_deduped`). A custom `QueueStore` must honour both to pass `runQueueConformance`, and `JobInspection` gains `concurrencyKey`.

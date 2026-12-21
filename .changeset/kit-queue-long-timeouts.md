---
"@tropicalhub/kit-queue": patch
---

Fixed: `timeoutMs: Infinity`, or anything above about 24.8 days, aborted the job after a millisecond with `job_timeout`, because a timer cannot hold it. It is now capped at that length.

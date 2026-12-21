---
"@tropicalhub/kit-queue": patch
---

Fixed: an `onError` that threw ended the claim loop of its queue (or crashed the process with an unhandled rejection) while the worker still said it was healthy, and a job's own `onOutcome` that threw kept the worker's `onOutcome` from being called. Each hook now fails alone; a broken `onError` is logged as `error_hook_failed`. A retention purge that fails also reaches `onError` (phase `purge`), as the option always promised.

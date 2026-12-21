---
"@tropicalhub/kit-queue": patch
---

Fixed: `new RetryLaterError(message, NaN)` (what `Number()` gives for a Retry-After sent as a date) produced a run time that is not a date: the retry could not be stored and the job stayed running until its lease expired. A delay that is not a finite number now falls back to the job's declared backoff.

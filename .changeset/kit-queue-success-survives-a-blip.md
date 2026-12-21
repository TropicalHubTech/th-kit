---
"@tropicalhub/kit-queue": patch
---

Fixed: when the database failed for a moment right after a handler succeeded, the job was treated as if the handler had failed: a job with attempts left ran again, and a single-attempt one was marked dead (and reported as `dead` to `onOutcome`) although its work was done. Storing the success is now tried again for about a second; if the database stays down the row is left running for the lease sweep, and no failure of the handler is reported.

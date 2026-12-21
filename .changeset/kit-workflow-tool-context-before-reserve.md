---
"@tropicalhub/kit-workflow": patch
---

Fixed: `toolContext` of an agent stage ran after the cost was reserved in the ledger. When it threw, the reservation was never settled (it counted against the month and the run until the end of the period) and the run stayed `running` with the error lost in the step's job. It is now built together with the stage input, before any reservation, and a failure pauses the run as `input_error` like a failure of `input.build`.

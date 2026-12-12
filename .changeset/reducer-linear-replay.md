---
"@tropicalhub/kit-workflow": patch
---

Replaying a long log is now linear. `reduceEvents` copied `signalKeys` and `context` on every `signal_received`, and the in-memory event store copied the whole log on every append, so both grew quadratically with the length of a run. `reduceEvents` now appends in place to the states it owns (`applyEvent` stays pure), and the memory store appends in place (`load` still returns copies). No public contract changes.

---
"@tropicalhub/kit-workflow": minor
---

Concurrent writers no longer lose what already happened or run a step twice.

- A model call or an external effect whose append conflicts with another write (an owner change, a signal, a decision) is written again; if the run moved on it is kept with `isLate: true`. Before, the job failed and repeated the effect, and the cost disappeared from the log.
- `perform` and `precheck` receive `context.idempotencyKey`, the same for every attempt of one approved execution, and a logged result is no longer prechecked again. External effects are at least once: pass the key on.
- Signals no longer go back over an action that is running or has a logged result. A `reopen` during a model call keeps the cost and drops the stale answer.
- `engine.decide` and `queue.decide` take `{ requestSeq: state.pendingGate.seq }` and refuse a gate reopened since; decisions, resumes and step writes survive unrelated writes; the rework limit is written together with the decision.
- The queue adapter runs one step of a run at a time across workers. `kick(runId, { fresh: true })` (recovery and `resume` of a running run) adds nothing while a step waits or runs.
- New: `actionIdempotencyKey`, `ActionContext`, `state.pendingGate`, `state.startedStages`, `state.actionInFlight`, `state.actionCompletedSeq`. Needs kit-queue with `concurrencyKey`.

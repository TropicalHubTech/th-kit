---
"@tropicalhub/kit-workflow": minor
---

Concurrent writers no longer lose what already happened or run a step twice.

- A model call or an external effect whose append conflicts with another write (an owner change, a signal, a decision) is written again; if the run moved on it is kept with `isLate: true`. Before, the job failed and repeated the effect, and the cost disappeared from the log.
- `perform` and `precheck` receive `context.idempotencyKey`, the same for every attempt of one approved execution, and a logged result is no longer prechecked again. External effects are at least once: pass the key on.
- Signals never go back over an action that ran. While one is running, the rewind is held: applied if the attempt fails, dropped if the result is logged, and a person decides (`needs_intervention`, cause `signal_held`) when the outcome is unknown. A version change now counts as a new opening of the waiting gate. A `reopen` during a model call keeps the cost and drops the stale answer.
- `engine.decide` and `queue.decide` take `{ requestSeq: state.pendingGate.seq }` and refuse a gate reopened since; decisions, resumes and step writes survive unrelated writes; the rework limit is written together with the decision.
- The queue adapter runs one step of a run at a time across workers. `kick(runId, { fresh: true })` (recovery and `resume` of a running run) adds nothing while a step waits or runs.
- New: `actionIdempotencyKey`, `ActionContext`, `state.pendingGate`, `state.startedStages`, `state.actionInFlight`, `state.actionCompletedSeq`. Needs kit-queue with `concurrencyKey`.

Upgrade every process of a workflow together. Do not run old and new engines over one log, and do not roll back after a late record (`isLate`): older reducers refuse it. A log written by an earlier build in which a signal went back over an action that was still running no longer replays.

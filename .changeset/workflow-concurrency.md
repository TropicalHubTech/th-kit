---
"@tropicalhub/kit-workflow": minor
---

Concurrent writers no longer lose what already happened or run a step twice.

- A model call or an external effect whose append conflicts with another write (an owner change, a signal, a decision) is written again; if the run moved on it is kept with `isLate: true`. Before, the job failed and repeated the effect, and the cost disappeared from the log.
- `perform` and `precheck` receive `context.idempotencyKey`, the same for every attempt of one approved execution, and a logged result is no longer prechecked again. External effects are at least once: pass the key on.
- Signals never go back over an action that ran. While one may have run without a logged result, the rewind is held: it applies on its own only if no attempt can have run, is dropped if the result is logged, and otherwise a person decides (`needs_intervention`, cause `signal_held`): `resume` then requires `heldSignal: { choice: "apply" | "dismiss", seq: state.heldRewind.seq }` and throws `HeldSignalError` without it, for another choice, or when a newer signal was held meanwhile. An attempt replaced by a newer one never calls `perform` and stops driving the run. A version change now counts as a new opening of the waiting gate and of the open question. A `reopen` during a model call keeps the cost and drops the stale answer.
- `engine.decide` and `queue.decide` take `{ requestSeq: state.pendingGate.seq }` and refuse a gate reopened since; decisions, resumes and step writes survive unrelated writes; the rework limit is written together with the decision.
- The queue adapter runs one step of a run at a time across workers. `kick(runId, { fresh: true })` (recovery and `resume` of a running run) adds nothing while a step waits or runs.
- New: actions that must not repeat. `perform` throws `ActionNotRetryableError`, or the stage declares `autoRetry: false` (also covers an attempt that never reported); the run goes to `needs_intervention` with cause `not_retryable` and only `resume` runs it again. `stage_failed` gains `outcomeUnknown`.
- New: `ActionNotPerformedError`. `perform` throws it to state that the attempt left nothing outside: it does not count as possibly executed and a signal back applies on its own. It changes no retry rule. Any other error still means the outcome is unknown. `stage_failed` of an action says `outcomeUnknown: false` when the attempt certainly did nothing.
- Every new `key` of a signal is a new event: written and remembered, and a person who saw an older held signal must look again. `state.heldRewind.signals` lists what is waiting. New: `collapseHeldCopies: true` on a signal declaration, for a signal your own code restates and may resend under a new key: while one with the same payload is held, another writes nothing (`duplicate: true`), so resending neither grows the log nor makes a person's answer stale.
- With `autoRetry: false`, a signal held during a call that did nothing now takes the run back and leaves it in `needs_intervention` until `resume`, instead of running on.
- An attempt replaced by a newer one, or resumed past, stops driving the run however it ends, so it never starts another beside the one that took over.
- The same `heldSignal` answer by the same person, repeated while the run is running, is accepted and writes nothing, so a `queue.resume` whose enqueue failed is healed by calling it again.
- New: `actionIdempotencyKey`, `ActionContext`, `state.pendingGate`, `state.startedStages`, `state.actionInFlight`, `state.actionCompletedSeq`. Needs kit-queue with `concurrencyKey`.

A log written by an earlier build has action failures without `outcomeUnknown`, which replay as calls that did nothing (no signal is held for them). Do not read that as proof: treat such a failure as one that may have gone out, and check the external system by its idempotency key before resuming or letting a signal take the run back.

Upgrade every process of a workflow together. Do not run old and new engines over one log, and do not roll back after a late record (`isLate`): older reducers refuse it. A log written by an earlier build in which a signal went back over an action that was still running no longer replays.

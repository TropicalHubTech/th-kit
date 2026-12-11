---
"@tropicalhub/kit-workflow": minor
---

A run now has an owner. `state.owner` (`string | null`, null at the start) changes only through the new `owner_changed` event (`from`, `to`, `by`), accepted in any status and stage (also `done` and `discarded`) and never touching the stage, the status or the approvals. `engine.assign(runId, { to, by, expectedOwner? })` records it: `to: null` releases the run, assigning to the current owner writes nothing, and a different current owner than `expectedOwner` throws `OwnerConflictError` (`owner_conflict`, carries `currentOwner`) without writing, so of two simultaneous claims (`expectedOwner: null`) only one wins. It retries up to 3 times on `ConcurrencyError`, rereading the owner, and never runs or queues a step. No migration is needed: the event is JSON in the same log.

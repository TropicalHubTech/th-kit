---
"@tropicalhub/kit-workflow": minor
---

An agent stage may declare a forward jump, `skip: { to, when: (output, state) => boolean }`, for stages a run turns out not to need. `to` must be a later agent or check stage. `when` is synchronous, returns a boolean and reads the checked output before `enrich`. `defineWorkflow` refuses a jump over a gate or action that guards anything not jumped, and a rework or reopen into the middle of one. A jump clears what an earlier pass left in the jumped stages, keeping what an action did. The jump is recorded in the log (`stage_completed.skippedTo`), so replay never evaluates `when` again and survives a later change of the declared skip; logs without the field reduce as before. Also fixed: a workflow whose last stage is a gate is now `done` when the gate approves, instead of failing with `InvariantError` after 200 steps.

Upgrading, only for a workflow that declares `skip`: move every process that writes or reads its log to this version before the first jump, with no rolling update. 0.1.0 ignores `skippedTo` and puts such a run at the next declared stage, so there is no rollback once a run has jumped.

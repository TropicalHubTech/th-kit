---
"@tropicalhub/kit-workflow": minor
---

An agent stage may declare a forward jump, `skip: { to, when: (output, state) => boolean }`, for stages a run turns out not to need. `to` must be a later agent, check or gate stage; `defineWorkflow` refuses a jump over the gate of an action that would still run, or over work a later gate reviews. The jump is recorded in the log (`stage_completed.skippedTo`), so replay never evaluates `when` again, and logs without the field reduce as before.

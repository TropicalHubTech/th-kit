---
"@tropicalhub/kit-workflow": minor
---

`engine.changeVersion(runId, { version, by, inputPatch })` moves a paused run to another version of the rules it was started under: it records `version_changed` (from, to, who asked), merges `inputPatch` into the run's input (validated by the workflow's `input` schema before anything is written) and never runs a step. Only a paused run may change (`waiting_gate`, `waiting_decision`, `paused_budget`, `needs_intervention`); a run that may have a step in flight or has ended is refused with `VersionChangeNotAllowedError`. Lets a consumer pin a run to a snapshot of its rules and upgrade it only by an explicit, logged action.

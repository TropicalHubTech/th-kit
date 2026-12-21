---
"@tropicalhub/kit-workflow": patch
---

Fixed: when `start` or `decide` of `createWorkflowQueue` wrote its event and the queue then failed, the run stayed `running` with no job, and calling again only threw `RunAlreadyExistsError` or `GateNotOpenError`. The repeat still throws, and now enqueues the missing step, as `answer` and `resume` already did. It does so only while nothing ran since that call: a run whose step died still needs `resume`.

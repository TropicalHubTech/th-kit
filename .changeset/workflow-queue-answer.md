---
"@tropicalhub/kit-workflow": minor
---

Answering an agent's question now works through the queue adapter. `queue.answer(runId, requestSeq, decision)` validates the answer against the typed request, records it with who answered, and enqueues the next step, so a consumer that only enqueues can resume a run in `waiting_decision`. The question has an identity: `state.pendingDecision` carries `seq`, and `engine.answer(runId, decision, { requestSeq })` is first-answer-wins: a repeat throws the new `DecisionAlreadyAnsweredError` (`decision_already_answered`, with `answeredBy`), a question that is not the open one throws the new `DecisionNotOpenError` (`decision_not_open`), neither writes, and two workers answering at once cannot both write. A repeated `queue.answer` still enqueues the step if the first caller died before enqueueing. The error for answering a run that waits for nothing changed from `InvariantError` to `DecisionNotOpenError`. No migration: the log events are unchanged.

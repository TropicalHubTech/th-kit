---
"@tropicalhub/kit-workflow": minor
---

An agent stage's `skip` may declare `whenEnriched` instead of `when`: the same jump, asked after `enrich` and reading what it returned, for a condition on a value only `enrich` knows. Declare one of the two. A `whenEnriched` that throws or answers no boolean sends the run to a person without another model call. The action `enrich` reported stays in the log as a late `action_executed`, the intervention names it (cause `not_retryable`), and `resume` runs `enrich` again, so that effect must replace what the earlier run left. Replay follows the recorded jump and asks neither. Type change: `skip.when` is now optional, so code that calls `stage.skip.when` itself has to narrow it.

Fixed: a gate with `requireRecommendation` that sent the run back through `onNotRecommended` ignored `maxReworkRounds` and could loop, paying a model call each round. It now goes to `needs_intervention` (cause `rework_limit`) past the limit. A gate with no declared limit does the same once it has already sent the run back `maxStageAttempts` times; a person's decisions count in that number and are never limited by it.

Some error messages are shorter; their `code`s are unchanged.

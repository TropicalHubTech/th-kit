---
name: tropicalhub-kit-eval
description: Guides correct use of @tropicalhub/kit-eval, declarative evals for agent steps for Bun (defineEval, casesFromTranscripts, replayStep, runEval, closedGrader, checklistGrader, checkJudgeStability, hillclimb, createProposer, createSplit, toJsonl, renderComparison). Use when the user builds an eval or a regression set for a model step, grades answers with a checklist judge or a closed value, splits train and held-out cases, replays a recorded run with its context locked, improves an instruction, a skill or tool description or a model and effort pair against a score, lowers the cost of a step without losing quality, or when code imports @tropicalhub/kit-eval or @tropicalhub/kit-eval/testing.
---

# @tropicalhub/kit-eval

Use it to measure and improve one model step from real runs. Runtime is Bun. Cases come from the transcripts of `@tropicalhub/kit-workflow`; calls go through `@tropicalhub/kit-ai`.

## When to use it

A step has an answer you can grade (a closed value, or a text a checklist of binary statements can judge) and you want a number before and after a change. Do not use it to gate a deploy or to run on every commit: a run costs money.

## Recipe

1. Record transcripts (`createWorkflowEngine({ transcript })`), then `casesFromTranscripts(transcripts, { stage, scope })`. One scope per eval; a case of another scope throws.
2. Pick the grader: `closedGrader` when a schema or an enum closes the answer (keep `unclear` as its own value); `checklistGrader` for text, with statements that are true or false and checkable from `material`, and a judge model different from the one under test.
3. `defineEval({ key, scope, cases, step: replayStep({ provider }), grader, surfaces, objective, seed })`. Persist `definition.split` with the eval and pass it back as `split` so it never changes.
4. `runEval(definition)` for the baseline. Read the summary: score with its interval, cost, tokens, `infraErrors`. A baseline near 95% or more: climb `cost`, not quality. A score that does not rise with a stronger model means the task or the grader is ambiguous: fix that first.
5. `checkJudgeStability(grader, samples)`, then `hillclimb(definition, { surface, proposer })`. It returns a `Proposal` or `null`.
6. Show the proposal (before and after, scores on train and held-out, cost) to whoever decides, and apply it through your own flow. Never add an apply step to the loop.

## Pitfalls

- Choosing cases because today's model fails them measures that model's fingerprint. A hard case needs a person who can say why it is hard (`hard: { why }`).
- Gold labels must not come from the model under test: an expected value that is the model's own earlier answer makes it grade itself.
- A judge equal to the tested model throws. A candidate model equal to the judge is refused before any call.
- `unclear` is never folded into a value. Do not map it to `fail` in your own grader and then count it as `customer`.
- Do not paste the text of a failure into an instruction: `hillclimb` refuses it.
- The held-out cases are for the accept rule only. Do not print them into a prompt or a report that feeds the proposer.
- A noisy baseline (`NoiseTooHighError`) needs more cases or repeats, not more rounds.
- `skill_description` and custom `tool_description` surfaces need an `apply` function: only you know where the text is rendered in the request.

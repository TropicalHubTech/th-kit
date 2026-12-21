<div align="center">

# 🧪 @tropicalhub/kit-eval

**Declarative evals for agent steps. Cases come from run transcripts, the runner repeats one step with its context locked, and a hillclimb loop proposes the change it can prove.**

[![npm version](https://img.shields.io/npm/v/@tropicalhub/kit-eval?style=flat-square&color=cb3837&logo=npm)](https://www.npmjs.com/package/@tropicalhub/kit-eval)
[![license: MIT](https://img.shields.io/npm/l/@tropicalhub/kit-eval?style=flat-square&color=blue)](https://www.npmjs.com/package/@tropicalhub/kit-eval)
[![bun](https://img.shields.io/badge/runtime-bun-f9f1e1?style=flat-square&logo=bun&logoColor=black)](https://bun.sh)

</div>

---

## ✨ Why

- 🧾 **Declarative.** An eval is one `defineEval({ cases, grader, surfaces, objective, ... })` call, validated when it is declared: an incomplete or ambiguous one throws with the fix, before the first paid run.
- 📼 **Cases from transcripts.** `casesFromTranscripts` turns the [transcripts of kit-workflow](https://www.npmjs.com/package/@tropicalhub/kit-workflow) into cases. `replayStep` repeats the recorded model call with the context locked: the request is exactly what the run sent, and a tool answers what it answered in the run.
- 🎲 **A fixed split.** Train and held-out cases are drawn by seed before the first round and written down; a case added later is placed by the same rule and never moves another. The search never sees a held-out case.
- ⚖️ **Graders as cheap as the task allows.** `closedGrader` checks a closed value by code, with `unclear` as a third value that is never folded into another. `checklistGrader` has a judge answer binary statements, in a model other than the one under test.
- 🔁 **A judge you can trust.** `checkJudgeStability` grades the same output twice and reports every statement whose verdict changed.
- 📈 **A hillclimb that only proposes.** One change per round, on one declared surface, for one objective (quality or cost). A change is kept only when the held-out score holds or rises. The result is a proposal; nothing in the package can apply it.
- 🧾 **Reports.** One JSON line per case run, secrets masked, and a summary before and after with score, interval, cost and tokens.
- 🔒 **Scope by construction.** A case of one scope never enters the eval of another (`ScopeMixError`).
- 🧪 **Test without a model.** `@tropicalhub/kit-eval/testing` has a scripted judge; the replay and the proposer take any kit-ai provider, so the kit-ai fake runs the whole loop for free.
- 🪶 **No third-party dependencies.** Only Bun and the sibling kit packages.

## ⚡ Performance

The runner adds no work of its own beyond the calls it makes: the cost of an eval is the model calls of the step, of the judge and of the proposer, which each report tokens and cost. Size (gzip): <!-- bench:size.sizes.kit-eval.gzipBytes /1000 -->9.4 KB.

## 📦 Install

```sh
bun add @tropicalhub/kit-eval @tropicalhub/kit-workflow @tropicalhub/kit-ai
```

## 🚀 Quick start

```ts
import { createWorkflowEngine, listTranscripts } from "@tropicalhub/kit-workflow";
import {
  casesFromTranscripts,
  checklistGrader,
  defineEval,
  hillclimb,
  createProposer,
  replayStep,
  runEval,
  renderComparison,
} from "@tropicalhub/kit-eval";

// 1. Cases: the reply stage of runs that ended well, in one scope.
const transcripts = await listTranscripts(
  { workflow, events, transcripts: transcriptStore },
  "acme",
);
const cases = casesFromTranscripts(transcripts, { stage: "reply", scope: "acme" });

// 2. The eval: what to repeat, how to grade it, what may change, what for.
const replies = defineEval({
  key: "reply_quality",
  scope: "acme",
  cases,
  seed: "reply-2026-1", // the draw of the split, written down with the eval
  step: replayStep({ provider }), // repeats the recorded call
  grader: checklistGrader({
    criteria: [
      { id: "no_internal_notes", statement: "The answer does not repeat an internal note." },
      { id: "facts_have_evidence", statement: "Each fact points to evidence in the material." },
    ],
    judge: { provider, model: "vendor/judge" }, // never the model under test
    material: (entry) => entry.input.request.messages,
  }),
  surfaces: [{ id: "instruction", kind: "instruction", current: "Write the reply..." }],
  objective: "quality",
});

const baseline = await runEval(replies); // { reports, summary }
const result = await hillclimb(replies, {
  surface: "instruction",
  proposer: createProposer({ provider, model: "vendor/writer" }),
});
if (result.proposal)
  console.log(renderComparison(result.proposal.scores.before, result.proposal.scores.after));
```

## 🧩 What an eval has

| Part        | What it is                                                                                                                                                                |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `cases`     | `{ id, scope, input, expected?, hard? }`. All of the eval's scope. A hard case says why it is hard. Ids are unique.                                                       |
| `step`      | The one thing repeated: `(input, candidate, context) => { output, model, usage }`. `replayStep` is the ready one; write your own for a call that is not a stage.          |
| `grader`    | `closedGrader`, `checklistGrader` or your own `{ kind, grade }`.                                                                                                          |
| `surfaces`  | What a hillclimb may change: `instruction`, `skill_description`, `tool_description`, `model_effort`. Nothing else: the engine, the loop and the gates are never surfaces. |
| `objective` | `quality` or `cost`. One per hillclimb.                                                                                                                                   |
| `seed`      | Draws the split. The split is part of the definition (`definition.split`): persist it, and pass it back as `split` to keep it.                                            |

## 🔁 The hillclimb

1. The baseline runs `noiseRepeats` times (default 2). Its spread is the noise; if it exceeds `minImprovement` the loop refuses to start (`NoiseTooHighError`).
2. With a checklist grader, the judge grades the same outputs twice; a verdict that changes stops the loop (`UnstableJudgeError`).
3. Each round the proposer sees the **training** cases only, offers one new value for the surface, and the eval runs it. A text that repeats 60 characters of a failing case is refused: the failure is for finding the cause, never pasted.
4. A round is kept only when the held-out score does not drop. For quality the training score must also rise by more than the noise; for cost the cost per run must fall by more than one percent. Infra errors void a round.
5. The result is a `Proposal` (before, after, scores before and after with intervals, cost, tokens), or `null`. The caller shows it and applies it, or not, through its own flow.

A kept round whose held-out score only held, with no gain, is marked `heldOutFlat`: the training set improved and the held-out set shows no proof yet.

## 🛡️ Rules

- The judge is never the model under test: `JudgeIsTestedModelError` is thrown at every call, and before a run when a candidate would put the judge model under test.
- `unclear` is a value of its own. Against another expectation it fails; it is never counted as one of the values.
- A step or a judge call that fails is `infra`, counted apart from the score.
- Reports pass the kit-workflow redactor: a report is a file that travels.
- Check your own grader with the tests of this package as examples; there is no engine of your own to test.

## 🤖 For AI agents

[AGENTS.md](./AGENTS.md), [llms.txt](./llms.txt) and the skill `tropicalhub-kit-eval`.

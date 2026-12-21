# @tropicalhub/kit-eval

## 0.1.2

### Patch Changes

- Updated dependencies
  - @tropicalhub/kit-ai@0.4.2
  - @tropicalhub/kit-workflow@0.3.2

## 0.1.1

### Patch Changes

- Updated dependencies [d0e05be]
  - @tropicalhub/kit-tools@0.2.0
  - @tropicalhub/kit-ai@0.4.1
  - @tropicalhub/kit-workflow@0.3.1

## 0.1.0

### Minor Changes

- e597445: A new package for evals of agent steps. `defineEval({ cases, grader, surfaces, objective, ... })` is validated when it is declared; the train and held-out split is drawn by a fixed seed before the first round and never moves a case already placed. `casesFromTranscripts` turns kit-workflow transcripts into cases (a case of another scope is refused), and `replayStep` repeats the recorded model call with its context locked and the tools served from the recording. Graders: `closedGrader` (exact match on a closed value, with `unclear` as a third value that is never folded) and `checklistGrader` (binary statements judged by a model other than the one under test; an unreadable judgement is `unclear`), with `checkJudgeStability`. `runEval` counts plumbing failures as `infra`, apart from the score; reports are JSONL with secrets masked and a summary before and after (score with interval, cost, tokens). `hillclimb` makes one change per round on one declared surface (instruction, skill or tool description, model and effort) for one objective, keeps a change only when the held-out score holds or rises, refuses a text that pastes a failing case and a baseline whose noise exceeds the smallest gain worth acting on, and returns a proposal it never applies. A scripted judge is in `@tropicalhub/kit-eval/testing`.

### Patch Changes

- Updated dependencies [ec8aa13]
- Updated dependencies [00ef9b5]
- Updated dependencies [96d44ad]
- Updated dependencies [38872f2]
- Updated dependencies [39478b2]
- Updated dependencies [e597445]
  - @tropicalhub/kit-ai@0.4.0
  - @tropicalhub/kit-workflow@0.3.0

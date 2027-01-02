# @tropicalhub/kit-eval

## 0.1.12

### Patch Changes

- Updated dependencies [c3d467d]
- Updated dependencies [4eecb56]
  - @tropicalhub/kit-ai@0.11.0
  - @tropicalhub/kit-workflow@0.4.6

## 0.1.11

### Patch Changes

- Updated dependencies [1f12ae4]
  - @tropicalhub/kit-ai@0.10.0
  - @tropicalhub/kit-workflow@0.4.5

## 0.1.10

### Patch Changes

- Updated dependencies [f0b90a4]
- Updated dependencies [e135f13]
  - @tropicalhub/kit-tools@0.6.0
  - @tropicalhub/kit-ai@0.9.0
  - @tropicalhub/kit-workflow@0.4.4

## 0.1.9

### Patch Changes

- 20decc6: `@tropicalhub/kit-ai` brings a model catalog: declare a provider (driver, key, optional address) and list what its own API offers.

  - `/catalog`: `createModelCatalog` for `anthropic`, `claude-subscription`, `openai`, `openrouter`, `gemini`, `groq`, `mistral`, `deepseek`, `xai`, `ollama` and any `openai-compatible` address; live lists that are remembered (`createPostgresModelListStore`, `sql/ai-models.sql`), `resolve` by family, `newerThan`, and a priced `provider()`.
  - `/models` (browser-safe): readable names, families, `modelOptions` for a picker. `/icons` and `/icons/react`: provider and maker icons (from lobe-icons, MIT). `/prices`: the table of known prices with their sources.
  - The gateway takes `maxTokensField` and `omitTemperature`. `AiProvider` may carry `pricing` and `isCovered`.

  **Changes behaviour: a model with no price is now refused** instead of being charged a made-up fallback price. This applies to `createPricing`, `defaultPricing`, `answer`, `runToolLoop`, workflows and eval replays, and also to tests that use invented model ids (ids starting with `fake/` are still free).

  Migrating:

  - Give the price of each model you pay per use (`createPricing({ prices })`), or keep the old behaviour with `createPricing({ fallback: FALLBACK_PRICE })`. First-party list prices are already in the kit's table, which now replaces the fallback for them: recorded costs change.
  - `AiErrorCode` and `AnswerFailure` gain `"price_unknown"`: a `switch` or `Record` over them that must be exhaustive needs the new case.
  - A router, or a provider marked by `coveredProvider`, now brings its pricing: `answer` uses it when you pass none.

- Updated dependencies [20decc6]
  - @tropicalhub/kit-ai@0.8.0
  - @tropicalhub/kit-workflow@0.4.3

## 0.1.8

### Patch Changes

- Updated dependencies [25b81b4]
  - @tropicalhub/kit-tools@0.5.0
  - @tropicalhub/kit-ai@0.7.1
  - @tropicalhub/kit-workflow@0.4.2

## 0.1.7

### Patch Changes

- Updated dependencies
  - @tropicalhub/kit-ai@0.7.0
  - @tropicalhub/kit-workflow@0.4.1

## 0.1.6

### Patch Changes

- 4c3de2e: Tools can declare `approve` (`true`, `false` or a predicate over the validated input and context). `kit-ai` pauses before any tool of that step runs and returns `approval_required` with pending approvals and a JSON-serializable `resume`; `resumeAnswer` continues with approve, edit or deny decisions without repeating a paid call or charging twice, and settles only what each attempt spent. `kit-tools` exports `needsApproval` and validates `approve` at boot. `kit-mcp` refuses at boot a registry with an approval-gated tool because MCP has no approval step. `kit-eval` replay reports the loop reason when it stops for approval.
- Updated dependencies [3e170eb]
- Updated dependencies [9af3321]
- Updated dependencies [ec31dad]
- Updated dependencies [4c3de2e]
- Updated dependencies [3aa4567]
  - @tropicalhub/kit-ai@0.6.0
  - @tropicalhub/kit-tools@0.4.0
  - @tropicalhub/kit-workflow@0.4.0

## 0.1.5

### Patch Changes

- Updated dependencies [9d6b95a]
- Updated dependencies [9d6b95a]
- Updated dependencies [9d6b95a]
  - @tropicalhub/kit-ai@0.5.1
  - @tropicalhub/kit-tools@0.3.1
  - @tropicalhub/kit-workflow@0.3.5

## 0.1.4

### Patch Changes

- @tropicalhub/kit-workflow@0.3.4

## 0.1.3

### Patch Changes

- Updated dependencies [e2b1958]
- Updated dependencies [dee7282]
  - @tropicalhub/kit-ai@0.5.0
  - @tropicalhub/kit-workflow@0.3.3

## 0.1.2

### Patch Changes

- c5ae676: Fixed: `replayStep` compared the input of a tool call with the recorded one as text, so the same call with its fields in another order counted as `unrecordedCalls` and the tool failed in the replay. Postgres does not keep the order of the fields of a transcript, so this hit any tool with two or more arguments and made candidates look worse than they are.
- Updated dependencies [de5bcc0]
- Updated dependencies [24afd99]
- Updated dependencies [ddd432c]
- Updated dependencies [c987da2]
- Updated dependencies [5f6a0cf]
- Updated dependencies [ba009e9]
- Updated dependencies [3f283c8]
- Updated dependencies [c5c01e6]
- Updated dependencies [23c1ad2]
- Updated dependencies [7a58dec]
- Updated dependencies [c40d5c2]
  - @tropicalhub/kit-ai@0.4.2
  - @tropicalhub/kit-tools@0.3.0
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

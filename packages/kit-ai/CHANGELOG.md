# @tropicalhub/kit-ai

## 0.4.0

### Minor Changes

- Streaming. `CallOptions.onText` gets all the text of the current attempt as it is written. The fake streams when it is passed; so does the new `createAnthropicProvider` (the Claude Messages API with structured output, from `@tropicalhub/kit-ai/anthropic`, with `readAnthropicMessage`); the gateway does once given `readStream: readGatewayStream`. `runToolLoop({ onText })` takes back what a superseded or failed step showed. An assistant declares `output.stream: streamedField("reply")` and `answer` shows only that field through `AnswerDeps.onText`, with the leak and link checks applied while it grows. `streamedField`, `readGatewayStream`, `readPartialAnswer`, `createTextFeed` and `readServerSentEvents` come from `@tropicalhub/kit-ai/streaming`; the fake gained `chunkCharacters`, `chunkDelayMs` and `failMidStream`. Calls without `onText` behave as before. A custom `AiProvider` needs no change: one that ignores `onText` simply does not stream.

## 0.3.0

### Minor Changes

- `extractJsonObject` reads the first JSON object of a model reply (code fence and prose tolerated), and `runToolLoop` takes an `onCall` callback that reports each model call with its own tokens and cost, so a log can record calls one by one.

### Patch Changes

- 4a84d75: The `AGENTS.md` guide shipped in each package, and the `llms.txt` and `llms-full.txt` generated from it, are now written in English, like the rest of the published text.
- c7ecb73: README: a Performance section with measured numbers (throughput, latency or per-call overhead, and gzip size), the machine, the command to reproduce and the limits of each number.
- Updated dependencies [4a84d75]
- Updated dependencies [c7ecb73]
  - @tropicalhub/kit-tools@0.1.3

## 0.2.3

### Patch Changes

- more precise skills
- more precise skills and docs

## 0.2.2

### Patch Changes

- Ship agent skills inside the package (`skills/<name>/SKILL.md`, installed by `bunx th-skills install` from `@tropicalhub/skills`) and add a "For AI agents" section to the README.
- More precise skills: examples import modules without the `.ts` extension, show where each import comes from, and cover the test setup (DOM, shared fake clock, invalid output, replay).
- `historyLimit: 0` now sends no past messages to the model; it used to send the whole history (`slice(-0)`). Other values behave as before.
- Updated dependencies
  - @tropicalhub/kit-tools@0.1.2

## 0.2.1

### Patch Changes

- New README and metadata
- Updated dependencies
  - @tropicalhub/kit-tools@0.1.1

## 0.2.0

### Minor Changes

- Gaps found while adopting the kit in a real project.

  - `createFakeProvider({ respond })`: default response when nothing is scripted.
  - `HistoryTurn<Data>` with `data`, threaded through `defineAssistant`, `answer` and `buildPrompt` (new `History` type parameter), so consumers need no casts.
  - `scrubPersonalData` options `replacement` and `patterns` (extra patterns run first).
  - `CostLedger.update(key, patch, { expectedLockVersion })` with optimistic locking, `FeatureSwitch.lockVersion`, and `CostLedger.callsToday(key)` for admin screens.
  - `AbuseSuiteOptions.startEnabled`.
  - `CostLedger.detach({ scope, subject })` detaches usage rows when an owner is erased (LGPD), keeping the cost in the month total.

  Migration notes (breaking for custom ledgers and callers of `update`):

  - Apply `sql/ai-ledger.sql` again: it adds `ai_features.lock_version integer NOT NULL DEFAULT 0` (additive, idempotent). A table altered by your own migration keeps working if the column is numeric.
  - `update` now returns `{ ok: true, lockVersion } | { ok: false, reason: "not_found" | "conflict" }` instead of nothing.
  - Custom `CostLedger` implementations must add `callsToday` and `detach`; `FeatureSwitch` has the new `lockVersion`.

# @tropicalhub/kit-ai

## 0.11.0

### Minor Changes

- c3d467d: The model catalog brings an `opencode` driver, for OpenCode's public lists of models.

  - At OpenCode's addresses listing needs no key, and a key or header you gave is never sent to the list; a `url` of yours is asked like any other. Each model keeps its exact id, with maker, name, release date, limits, capabilities, kind and the API's price with its longer-context tier.
  - `auth: "subscription"` on a declaration is the Go plan: its own list and address, covered by default like the other subscriptions. **With OpenCode's "Use balance" on (Go Teams starts with it on), declare `isCovered: false`**, or calls cost money with zero in the ledger and no ceiling.
  - A price by the hour counts at its dearer value, one that changes on a date changes that day even from a kept list, and a condition, cost key or unit the kit cannot apply leaves the model without a price.
  - An OpenCode icon for `providerIcon`, and `zhipuai` is now read as the maker `zai`.

  `ProviderDriver` gains `"opencode"`: a `switch` or `Record` over it that must be exhaustive needs the new case.

- 4eecb56: `@tropicalhub/kit-ai` knows when a subscription ran out and rests it until its hour.

  - `createSubscriptionPool` (`/connections`): several subscriptions in order. `usable(model?)` gives the ones that can answer now, ready for a router. One that reached its limit or was refused leaves until its hour (8 days at most, `unknownRestMs` when none was said), a window ending in a family (`seven_day_opus`) rests only that family, and an overload rests nobody. `onRest` lets the app store it, with the writes of one entry in order and a failed one tried again; a changed `version` clears it. A window that paid extra usage goes on serving is not a limit. `coveredProvider` keeps `close`.
  - `AiProviderError` gains `retryAt`, `limitWindow` and `isUsageLimit`. The Claude subscription provider fills them, the gateway and the Anthropic provider fill `retryAt` from the `Retry-After` of a 429, and `runToolLoop`, `answer` and the subagents hand them on.
  - `createDeviceAuth`: `body: "form" | "json"`, `headers`, boolean `authorizationFields`, and `credentialFields` kept in `OAuthCredential.extra`, which `providerFor` of `createSubscriptionProvider` takes as a second argument.
  - `/testing`: `fakeUsageLimit`.

  **Changes behaviour:**

  - A limit of a subscription that the program names only as a rejected `rate_limit_event` is `unavailable` when nothing was billed, as the other signs of it already were.
  - A failed run of a subscription without tools now says its tokens in `AiProviderError.spent`, so the loop and the ledger count them, and a covered connection is charged nothing for it.
  - A limit that arrives after tokens were billed, or after a tool ran, is `invalid_response`, so a router does not move on with the same question: read `AiProviderError.isUsageLimit`, not the code, to know a subscription ran out.
  - `createDeviceAuth`: while polling, 408, 429 and 5xx are `pending` instead of an error (a 429 that says `slow_down` is `slow_down`), so the caller's `expiresAt` is what ends the polling; any other refusal of a poll throws `refused`; `refresh` only fails with `refused` or `unavailable` (a timeout and a page instead of JSON were `timeout` and `invalid_response`); a `verification_uri` that is not http or https is `invalid_response`.

## 0.10.0

### Minor Changes

- 1f12ae4: The Anthropic provider caches the prompt of a tool loop, and the cost follows what the cache really charges.

  - A request with tools, or with tool results, asks for the 5-minute prompt cache (a marker on the system prompt and the automatic one on the conversation). A single call without tools is sent as before.
  - `CompletionResult` has `cacheReadTokens` and `cacheWriteTokens`, both inside `inputTokens`, which still means the whole prompt. `Pricing.costMicros` takes them as an optional fourth argument (`CachedTokens`); `runToolLoop`, `answer`, `resumeAnswer` and the router pass them. A caller with its own ledger that computes a cost from a result should pass the result there.
  - `ModelPrice` and its `longContext` take the optional `cacheReadUsdMicrosPerMillionTokens` and `cacheWriteUsdMicrosPerMillionTokens`, and the table of known prices gives them for every Claude model. Without them a read costs as input and a write 1.25 times the input.
  - Estimates, and so reservations, take the whole prompt at the cache write rate where it is dearer than the input: for Claude models the input part of a reservation is 25% higher than before. The same estimate is what a call that may have run, or reported no usage, is charged.

## 0.9.0

### Minor Changes

- e135f13: `@tropicalhub/kit-ai` runs the host's tools on a Claude subscription. `runToolLoop` and `answer` take the same tool declarations on either connection: the `claude` binary holds the loop and asks the host process for each tool over its own stdin and stdout (no port and no token), with built-in tools off and no settings, skills, memory or MCP of the machine.

  - `runToolLoop`: `maxToolCalls`, `maxTokens` and `onToolStart`, on both connections (`AnswerDeps` takes `onToolStart` too).
  - New in the public types: `CallOptions.toolHost` (`ToolHost`), `CompletionResult.steps`, `AiProviderError.spent`, `ToolLimitError`, `ClaudeSubscriptionOptions.toolRunTimeoutMs`.
  - `/claude-fake`: `fakeToolCall` plays a run with tools; `FakeRun` says the `pid`, the tools listed and what the host answered.

  - `runToolLoop`: `maxToolResultChars` raises the limit of a tool result (4,000 characters by default), on both connections; `estimateLoopCostMicros` takes the same number.
  - Tools get the signal of the caller (`execute`'s third argument), and on a subscription also the one of the deadline; a subagent tool stops with its caller.
  - No tool starts once that signal has aborted, on either connection: it is recorded as `failed`.

  **Changes behaviour:**

  - A request with tools that reaches a subscription through the loop used to be refused (`unavailable`), so a router or a fallback sent it to the next connection. It now runs on the subscription. It is still refused when a tool declares `approve`, when a middleware has `beforeModel` or when `messages` already hold tool calls.
  - A tool result over the limit is now `bad_output` in `toolRuns`, `onToolRun` and `afterTool` too, not only for the model.

### Patch Changes

- Updated dependencies [f0b90a4]
  - @tropicalhub/kit-tools@0.6.0

## 0.8.0

### Minor Changes

- 20decc6: `@tropicalhub/kit-ai` brings a model catalog: declare a provider (driver, key, optional address) and list what its own API offers.

  - `/catalog`: `createModelCatalog` for `anthropic`, `claude-subscription`, `openai`, `openrouter`, `gemini`, `groq`, `mistral`, `deepseek`, `xai`, `ollama` and any `openai-compatible` address; live lists that are remembered (`createPostgresModelListStore`, `sql/ai-models.sql`), `resolve` by family, `newerThan`, and a priced `provider()`.
  - `/models` (browser-safe): readable names, families, `modelOptions` for a picker. `/icons` and `/icons/react`: provider and maker icons (from lobe-icons, MIT). `/prices`: the table of known prices with their sources.
  - The gateway takes `maxTokensField` and `omitTemperature`. `AiProvider` may carry `pricing` and `isCovered`.

  **Changes behaviour: a model with no price is now refused** instead of being charged a made-up fallback price. This applies to `createPricing`, `defaultPricing`, `answer`, `runToolLoop`, workflows and eval replays, and also to tests that use invented model ids (ids starting with `fake/` are still free).

  Migrating:

  - Give the price of each model you pay per use (`createPricing({ prices })`), or keep the old behaviour with `createPricing({ fallback: FALLBACK_PRICE })`. First-party list prices are already in the kit's table, which now replaces the fallback for them: recorded costs change.
  - `AiErrorCode` and `AnswerFailure` gain `"price_unknown"`: a `switch` or `Record` over them that must be exhaustive needs the new case.
  - A router, or a provider marked by `coveredProvider`, now brings its pricing: `answer` uses it when you pass none.

## 0.7.1

### Patch Changes

- 25b81b4: A tool can refuse on purpose and say why: `throw new ToolRefusal("This project does not exist.")`. `runTool` answers `{ ok: false, reason: "refused", message }` without calling `onError`, `kit-ai` tells the model the message and `kit-mcp` answers it to the client. Any other error still answers `failed` and says nothing. `ToolFailure` gains `"refused"`: a `switch` or `Record` over it that must be exhaustive needs the new case.
- Updated dependencies [25b81b4]
  - @tropicalhub/kit-tools@0.5.0

## 0.7.0

### Minor Changes

- Connections between one provider and the two ways of paying for it. `@tropicalhub/kit-ai/connections` exports `createDeviceAuth` (OAuth device sign-in and token refresh), `createSubscriptionProvider` (a credential kept fresh before its expiry and after a refusal, with answers covered at zero cost), `coveredProvider` and `createAuthRouter` (each route chooses API or subscription; the other answers only when the chosen one is not configured, or on a failure that charged nothing when `fallbackToOther` is on). The gateway provider accepts `format` (`json_schema`, `json_object` or `auto`, falling back to a JSON object with the schema in the prompt on 400/422), `fallbackUrl` on 401/403, `headers` for one call and extra `body` fields.

## 0.6.0

### Minor Changes

- 3e170eb: Added middleware hooks around model and tool calls (`AnswerDeps.middleware` / `runToolLoop`), the typed `schema` builder (`string/integer/number/boolean/enum/array/nullable/object` with `parse`/`parseJson`) and `createClassifier` in `/decisions` for yes/no, choice and score over a decision provider or any model provider/router.
- 9af3321: Added subagents and fan-out: `runSubagents` runs specialist assistants side by side with a shared timeout, optional shared budget ledger (`createBudgetLedger`) and partial results; `createSubagentTool` exposes an assistant as a validated tool; failures throw `SubagentError`.
- 4c3de2e: Tools can declare `approve` (`true`, `false` or a predicate over the validated input and context). `kit-ai` pauses before any tool of that step runs and returns `approval_required` with pending approvals and a JSON-serializable `resume`; `resumeAnswer` continues with approve, edit or deny decisions without repeating a paid call or charging twice, and settles only what each attempt spent. `kit-tools` exports `needsApproval` and validates `approve` at boot. `kit-mcp` refuses at boot a registry with an approval-gated tool because MCP has no approval step. `kit-eval` replay reports the loop reason when it stops for approval.

### Patch Changes

- ec31dad: Added `@tropicalhub/kit-chat`: conversations around a Kit AI assistant with an owner-scoped store (memory and Postgres), idempotent turns by reference, persisted pending tool approvals with `decide`, adapter channel bindings (`channel`/`channelRef`), web SSE and AG-UI transport with disconnect cancellation, a framework-free client/controller, thin React hooks, a scriptable fake client and a store conformance suite. `kit-ai` now forwards `onToolRun` through `AnswerDeps` on `answer` and `resumeAnswer`.
- Updated dependencies [4c3de2e]
  - @tropicalhub/kit-tools@0.4.0

## 0.5.1

### Patch Changes

- 9d6b95a: Removing e-mail addresses from what a person wrote now takes time proportional to the text: a very long text with no spaces used to take seconds, during which the process answered nobody else. Fixed: a model named like something every object inherits (`constructor`) had a cost of `NaN`, which no ceiling refuses; it now costs the fallback price.
- Updated dependencies [9d6b95a]
  - @tropicalhub/kit-tools@0.3.1

## 0.5.0

### Minor Changes

- e2b1958: Several providers behind one, and models that decide. `createModelRouter` (`@tropicalhub/kit-ai/router`) names routes, each with the models that serve it in order of preference; it is a plain `AiProvider`, moves to the next target only when nothing was charged, lets one that failed rest, and prices a reservation by the dearest model of the route. An assistant may name its model or route in `defineAssistant({ model })`; the admin's switch still wins, and without it nothing changes. `@tropicalhub/kit-ai/decisions` answers closed questions (`yesNo`, `choice`, `score`) with probabilities: `createSystemOneProvider` for TypeSafe's Jev and servers of the same dialect, `createModelDecider` for a language model answering the same questions, `createFallbackDecider` and `createFakeDecider`.

### Patch Changes

- dee7282: An answer that stopped with `schema_enforcement_failed` (Claude Opus 5.6 and Sonnet 5.6) or `refusal` gives no text and no tool to run: its tool input can be cut anywhere. Its tokens still count.

## 0.4.2

### Patch Changes

- de5bcc0: The leak and link checks of an answer now also run on its decoded text. Before, they read only the raw JSON, so a link, a piece of the rules or the control code that the model wrote with JSON escapes (`https:\/\/`, `\u003c`, words joined by `\n`) passed and reached the person. Such an answer is refused with `invalid_output`, like the plain one.
- 24afd99: On Postgres, the per-scope ceiling now holds when two assistants spend on the same scope at the same moment. Before, each one locked only its own feature, so both could take the last room of the scope and pass its ceiling. No table changes: a reservation with a scope takes one more advisory lock.
- ddd432c: A `createScreen` rule whose pattern has the `g` flag now refuses the same text every time. Before, the pattern kept its position between calls, so every other attempt passed the screen and reached the paid call.
- c987da2: The cost reserved for an answer, and the cost of a call whose usage was not reported or that may have been charged before failing, now count the answer's schema, the tool definitions and the tool inputs, which providers charge as part of the prompt. Before, only the texts counted, so with large tools the ledger held less than the calls could cost and a ceiling could be passed. Reservations grow by that amount: a ceiling with room for only a few answers may refuse a little earlier. `budgetMicros` of `runToolLoop` is compared as before.
- Updated dependencies [5f6a0cf]
- Updated dependencies [ba009e9]
  - @tropicalhub/kit-tools@0.3.0

## 0.4.1

### Patch Changes

- Updated dependencies [d0e05be]
  - @tropicalhub/kit-tools@0.2.0

## 0.4.0

### Minor Changes

- ec8aa13: Streaming. `CallOptions.onText` gets all the text of the current attempt as it is written. The fake streams when it is passed; so does the new `createAnthropicProvider` (the Claude Messages API with structured output, from `@tropicalhub/kit-ai/anthropic`, with `readAnthropicMessage` for a project that builds its own request); the gateway does once given `readStream: readGatewayStream`. `runToolLoop({ onText })` takes back what a superseded or failed step showed. An assistant declares `output.stream: streamedField("reply")` and `answer` shows only that field through `AnswerDeps.onText`, with the leak and link checks applied while it grows. `streamedField`, `readGatewayStream`, `readPartialAnswer`, `createTextFeed` (with `latest()` and an injectable clock) and `readServerSentEvents` come from `@tropicalhub/kit-ai/streaming`; the fake gained `chunkCharacters`, `chunkDelayMs` and `failMidStream`. New: `createClaudeSubscriptionProvider` (`@tropicalhub/kit-ai/claude-subscription`), a Claude subscription served by the `claude` binary in isolation, with its fake binary `createFakeClaude` (`@tropicalhub/kit-ai/claude-fake`). Calls without `onText` behave as before. A custom `AiProvider` needs no change: one that ignores `onText` simply does not stream.
- 00ef9b5: `createClaudeSubscriptionProvider` takes `environment(request)`: further variables for the `claude` child, for what the binary reads from its environment (for example how long it keeps a prompt in the cache). The fixed environment, the token and the isolated directories come after them and always win.
- 96d44ad: A provider may say what a call cost (`CompletionResult.costMicros`), and the tool loop charges that in place of the price table's price of `model`: in its totals, in `onCall` (so in a workflow's `model_called` events and run cost) and in what the cost ledger settles. A call that ran a second model inside, or read cached tokens, is no longer charged as if all of it were the model asked for.
- e597445: A run can keep a transcript for evals. `createWorkflowEngine({ transcript: { store, scope, context?, redact?, onError? } })` records the context locked at `start`, every model call (the request as sent, the answer, tokens, cost) and every tool run (input, outcome, output) of the agent stages, in a `TranscriptStore` of its own (`createMemoryTranscriptStore`, `createPostgresTranscriptStore` with `migrateWorkflowTranscript`; append-only at the database). `readTranscript` joins it with the event log (input, stage outputs, gate decisions, cost, how the run ended) into one frozen `Transcript`; `labelTranscript` adds a later fact as a new record. A run belongs to the scope of its first write for good, secrets are masked before anything is stored (`createRedactor`), and a write that fails never fails the run. `runTranscriptStoreConformance` checks a store of your own. kit-ai: `runToolLoop` takes `onExchange` (what each model call was asked and answered, or how it failed) and `onToolRun` (each tool the model asked for, with the input it gave).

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

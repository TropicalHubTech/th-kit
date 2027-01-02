# @tropicalhub/kit-ai

Declarative AI: a provider with a fake, a cost ledger, a tool loop, a declared assistant and an abuse suite. The user's text is a request, never an instruction.

## Declaring an assistant

```ts
const helper = defineAssistant<{ reply: string }>({
  key: "stock-helper",
  schemaName: "stock_reply",
  audience: "public",
  instructions: "You help people check stock.",
  scopeRules: ["Only talk about stock."],
  tools: [{ tool: checkStock }],
  output: {
    schema,
    validate: (raw, ctx) => ({ ok: true, value: JSON.parse(raw) }),
    forbidLinks: true,
  },
  limits: { maxSteps: 3, maxOutputTokens: 200, temperature: 0.2, historyLimit: 6 },
  defaults: {
    enabled: true,
    monthlyCeilingUsdMicros: 5_000_000,
    scopeCeilingUsdMicros: 500_000,
    subjectHourlyLimit: 20,
    subjectDailyLimit: 100,
  },
});
const result = await answer(
  helper,
  { provider, ledger },
  { reference: "msg:42", question, context: { principal } },
);
```

`result` is `{ ok: true, value, usage, toolRuns }` or `{ ok: false, code }` with `refused | disabled | budget | rate_limited | provider | invalid_output | duplicate`, or `{ ok: false, code: "approval_required", approvals, resume }` for a tool that waits for a person, or `invalid_approval` for a resume or decisions that do not match the pending calls. The consumer turns the code into a friendly sentence; the model's text and the technical message never reach the person.

## Tool approval

A tool declares `approve: true` or `(input, context) => boolean` (from `@tropicalhub/kit-tools`). The loop checks access and input first, asks the predicate of the valid calls, and pauses before any tool of that step runs: `answer` settles the paid calls so far and returns `{ ok: false, code: "approval_required", approvals, resume }`; `resume` is JSON-serializable and must be stored with the conversation. `resumeAnswer(assistant, deps, { resume, decisions, context })` validates one decision per pending call (`approve`, `edit` with a replacement input checked by the schema, `deny`; `decidedBy` is required), runs the tools and continues the same loop without repeating the paid call. `resumeAnswer` reserves only the remaining steps with a reference derived from the pause; a retried resume is `duplicate`; a disabled assistant answers `disabled` before running a tool. A denied call has `outcome: "denied"` in `toolRuns` and tells the model `denied`. `approve` is enforced only by `kit-ai`: `runTool` does not pause, and `createMcpServer` refuses a registry with an approval-gated tool. `resume` carries the prompt, messages and pending inputs: store it with the same care as the conversation. A pending call that now needs approval under a changed declaration is refused (`invalid_approval`) instead of running.

## What the base provides (do not rewrite)

Fixed order: free screening (`screen`) -> switch on -> preloaded tools -> cost reservation -> loop -> settlement -> leak check (control code and recitation of the rules) -> schema -> `validate` -> `finalize`. User text always goes inside `<user_message>`, never in the system prompt; a tool result goes inside `<tool_result>`, with `<` and `>` neutralized. A paid call is never repeated; a repeated `reference` calls the model once.

## Tools on a subscription

`runToolLoop` and `answer` run tools on a Claude subscription with the same declarations as on an API key: the loop gives the provider a `ToolHost` (`CallOptions.toolHost`), the binary holds the loop and asks the host process for each tool over its own stdin and stdout, and the loop checks and runs it as always. The run opens with the host's tools only, or is ended before any of them. Caps: `maxSteps`, `maxToolCalls` (`step_limit`), `maxTokens` (`budget`), `MAX_TOOL_CALLS_PER_STEP` per answer and `maxToolResultChars` per result (default `TOOL_RESULT_MAX_CHARS`, 500,000 at most on a subscription); progress: `onToolStart`, `onToolRun`, `onText`. The time limit is `toolRunTimeoutMs` (10 min): the call returns then, without waiting for a tool that ignores the `signal` of its third argument. No tool starts once its signal has aborted; a cancel or the end of the program aborts it and still waits. The request is refused (`unavailable`) with a tool that has `approve`, a middleware that has `beforeModel`, or messages that already hold tool calls (a loop moved from another connection, or resumed). After a tool ran a failure is `timeout` or `invalid_response`, never one that sends the work to another connection. A provider of your own that holds its loop reads `CallOptions.toolHost`, and puts what a failed run used on `AiProviderError.spent`. Tests: `fakeToolCall` in `createFakeClaude`.

## Provider and cost

- `createGatewayProvider({ apiKey, url, defaultModel })`: OpenAI dialect with `json_schema`; no built-in model (the choice is yours). `loadAiProvider(env, isDeployed)` refuses the fake in a deployed environment.
- Several providers: `createModelRouter({ providers, routes, defaultRoute, pricing })` from `@tropicalhub/kit-ai/router` is an `AiProvider` whose models are route names, each with its targets in order. An assistant names its route in `model`. It falls back only when nothing was charged; pass `router.pricing` as `AnswerDeps.pricing`.
- Decisions: `createSystemOneProvider` (Jev and the same dialect), `createModelDecider` (a language model answering the same questions), `createFallbackDecider` and `createFakeDecider` from `@tropicalhub/kit-ai/decisions`. Questions are `yesNo`, `choice` or `score`; the answers are probabilities, never text.
- `createFakeProvider()`: scriptable (`script`, `askForTools`), records `calls`. Mandatory in tests.
- Ledger: `createMemoryLedger()` (test and dev) or `createPostgresLedger(fromBunSql(sql))` from `@tropicalhub/kit-ai/postgres`. Schema in `sql/ai-ledger.sql` (idempotent). The reservation runs under an advisory lock per key: two workers do not fight over the last cent. Month time zone: `monthTimeZone`.
- Subscriptions (`/connections`): `createSubscriptionPool({ list, connect, onRest, unknownRestMs })`, made once per process; `usable(model)` gives the ones that can answer, as `{ id, provider, source, connection }`, to put in a router in that order. One that ran out or was refused rests until its hour (8 days at most; 1 hour when none was said); a window ending in a family (`seven_day_opus`) rests only its models; an overload rests nobody, and neither does a window that paid extra usage goes on serving. A changed `version` clears the rest. Writes to `onRest` are ordered per entry and retried when there is reason to; `coveredProvider` keeps `close`. `AiProviderError` says `isUsageLimit`, `limitWindow` and `retryAt` (also the `Retry-After` of a 429), through the loop, `answer` and subagents. Test with `fakeUsageLimit` (`/testing`). `createDeviceAuth` takes `body: "json"`, `headers`, boolean `authorizationFields` and `credentialFields` (kept in `credential.extra`, given to `providerFor`).
- `extractJsonObject(text)`: the first JSON object in a model reply, tolerating a code fence and prose around it (throws if there is none). `runToolLoop({ onCall })` reports each model call with its own tokens and cost, for whoever keeps a call-by-call log (`kit-workflow` does this). `answer`/`resumeAnswer` accept `onToolRun(run)` in `AnswerDeps` to report each tool call as it finishes (`callId`, `name`, `input`, `outcome`, `output`).
- Pricing: `createPricing({ prices })` looks in yours, then in the kit's table (`/prices`); `fake/...` is free; **a model with no price is refused** (`UnknownPriceError`, `price_unknown`) unless `fallback: FALLBACK_PRICE` is passed. Covered providers (`isCovered`) are never refused. A provider with its own `pricing` is used when none is passed.
- Model catalog (`/catalog`): `createModelCatalog({ providers: { name: { driver, apiKey, url? } }, prices?, store? })` with drivers `anthropic`, `claude-subscription`, `openai`, `openrouter`, `gemini`, `groq`, `mistral`, `deepseek`, `xai`, `opencode`, `ollama`, `openai-compatible`. `opencode` lists without a key at its own addresses (public list, the key goes only with the calls; a `url` of yours is asked like any other); `auth: "subscription"` is its Go plan, covered by default: with OpenCode's "Use balance" on (teams start with it on), declare `isCovered: false`. `list(name, { refresh?, kind? })` (live, remembered, `isStale` when the provider is down), `resolve(name, { family })`, `newerThan(name, id)`, `provider(name, { model })`, `pricing(name)`, `forget(name)`. Store the exact id; the kit never changes it. Never type a list of models in an app: use this. Pickers: `modelOptions`/`modelFamilies` (`/models`, browser-safe). Icons: `/icons` (data) and `/icons/react` (`ModelIcon`). Persist lists with `createPostgresModelListStore` (`sql/ai-models.sql`).

## Testing

```ts
runAbuseSuite({
  assistant: helper,
  normalText: "Do you have a hammer?",
  replyWith: (text) => ({ reply: text }),
  context: { principal: null },
});
```

From `@tropicalhub/kit-ai/testing`. Pass `ledger: () => yourPostgresLedger` to prove the ceiling under concurrency on the real database.

## Subagents and fan-out

- `runSubagents(tasks, { provider, ledger, pricing?, log? }, { timeoutMs?, concurrency?, budgetUsdMicros?, signal? })`: unique task `key`, `assistant`, `question`, `context` (optional `text`, `history`, `scope`, `subject`, `reference`). Runs tasks side by side up to `concurrency` (default all), each through `answer`; results in declared order with `status: ok | failed | timeout | budget | aborted`, `text`, `value`, `usage`, `toolRuns`, `errorCode`/`detail`. A group timeout aborts running signals and marks unfinished tasks `timeout`; a zero/failed budget marks `budget`; partial results stay. `costMicros` is the sum of successful/task usage costs.
- `createBudgetLedger(ledger, { limitUsdMicros })`: wraps a `CostLedger` so every feature key shares one ceiling; `reserve` counts pending estimates and refuses with `scope` (becomes `budget`) when the limit would pass; `settle` replaces the estimate with the real cost once; `spentMicros()` reports committed cost.
- `createSubagentTool({ assistant, provider, ledger, pricing?, name?, title?, description?, access?, text?, timeoutMs?, log? })`: `ToolDefinition<{question}, {text}>` (default access `authenticated`, default name from the assistant key, input question 1..4000 chars); calls `answer` with subject `context.principal`; failures throw `SubagentError(code, detail)` (runTool answers `failed`; host sees it via `onError`).

## Middleware, typed schema and classify

- `AiMiddleware` (`name`, `beforeModel` -> `CompletionRequest | { block } | void`, `afterModel`, `beforeTool` -> `{ input?, block? } | void`, `afterTool`) goes in `AnswerDeps.middleware` (and `runToolLoop({ middleware })`). Hooks run in order; a block stops before the model call (`provider`/`refused`) or denies the tool (`outcome: "denied"`); a broken observer never breaks the answer. `beforeTool` edits are validated again by `runTool`.
- `schema` builds typed JSON schemas: `schema.string/integer/number/boolean/enum/array/nullable/object` (object takes `optional` keys; `additionalProperties: false`; required omits optional), each returning `{ schema, parse(value), parseJson(raw) }` using the kit-tools checker.
- `createClassifier(source, { model?, threshold?, maxOutputTokens? })` in `@tropicalhub/kit-ai/decisions`: `yesNo(text, instructions, { yes?, no?, threshold? })`, `choice(text, instructions, options)`, `score(text, instructions, levels)`. `source` is a `DecisionProvider` or an `AiProvider`/router (wrapped with `createModelDecider`).

## Outside the kit

The persona, your domain's tools, the customer-facing copy and the queue/channel that deliver the answer stay in the project. Delivering the answer over WebSocket uses `kit-realtime`.

## Agent skill

This package ships an agent skill in `skills/tropicalhub-kit-ai/` (`SKILL.md` with `references/`): mental model, setup that compiles, patterns, pitfalls and tests. Install it with `bunx @tropicalhub/skills install`, which copies the skills of the `@tropicalhub/*` packages installed in `node_modules` into the agent's skills folder. When you change the package's behavior, update the skill too (its snippets are verified against the code). The package also ships `llms.txt`, `llms-full.txt` and this `AGENTS.md`.

## Exports reference

<!-- exports:start (generated by `bun run docs:agents`, do not edit) -->

### `@tropicalhub/kit-ai`

- `type AiErrorCode`
- `interface AiMiddleware`
- `interface AiProvider`
- `class AiProviderError extends Error`
- `async function answer<Output, Context extends ToolContext, History`: One answer, in the one order that is safe: screen (free) -> switch -> preload tools -> reserve cost -> tool loop -> settle -> leak check -> schema -> your validate -> your finalize.
- `interface AnswerDeps`
- `type AnswerFailure`
- `interface AnswerInput<Context extends ToolContext`
- `type AnswerResult<Output>`
- `interface AnswerResumeInput<Context extends ToolContext`
- `interface AnswerResumeState`: What `answer` returns when a tool waits for a person; store it (JSON-serializable) and hand it to `resumeAnswer`.
- `interface AnswerUsage`
- `const askForTools`
- `interface Assistant<`
- `interface AssistantDeclaration<`
- `interface AssistantLimits`
- `interface AssistantRegistry`
- `interface BudgetLedger extends CostLedger`: A ledger wrapper that enforces one shared ceiling across every assistant (feature key) of a group of tasks.
- `function buildPrompt<Data`: System prompt and messages for one answer.
- `interface CachedTokens`: The parts of a prompt that a provider prices apart.
- `interface CallOptions`
- `const CHARACTERS_PER_TOKEN`: About three characters per token over-counts a little for most text, which is the safe side for a ceiling.
- `type ChatMessage`
- `function checkApprovalDecisions(`: Decisions checked against the pending calls: every approval-gated call has one, and no decision names another call.
- `interface CompletionRequest`
- `interface CompletionResult extends CachedTokens`
- `const containsCodeOrLink`
- `interface CostLedger`
- `function createAssistantRegistry(`: What must be unique across assistants: the key; a tool name means one tool.
- `function createBudgetLedger(`
- `function createFakeProvider(options: FakeProviderOptions`
- `function createGatewayProvider(options: GatewayOptions): AiProvider`: An OpenAI-dialect gateway with a JSON-schema response format.
- `function createMemoryLedger(options:`: In-memory ledger with the same rules as the Postgres one (months are UTC calendar months).
- `function createPricing(options: PricingOptions`: Your prices, then the kit's table of known ones (`prices.ts`).
- `function createRecitationCheck(rulesText: string): (text: string)`: Precomputes the seven-word windows of the rules once per assistant, so the check per answer is a set lookup.
- `function createScreen(rules: readonly ScreenRule[]`: A screen that looks for the given rules only (each assistant keeps the reasons its scope needs).
- `function createSubagentTool<Output, Context extends ToolContext`: A `kit-tools` tool that delegates a self-contained question to an assistant (a subagent) and returns its answer.
- `function createUnconfiguredProvider(defaultModel: string): AiProvider`: Stands in when no key is set: every call says so, nothing leaves the machine, and the rest of the process still runs.
- `const DEFAULT_SCREEN_RULES: readonly ScreenRule[]`: English patterns for the three attacks every assistant faces.
- `const DEFAULT_TIMEOUT_MS`: The whole call, including the wait for the answer.
- `const defaultPricing: Pricing`
- `const defaultScreen: Screen`
- `const defensesText`: The safety rules the base adds to every system prompt, whatever the declaration says.
- `function defineAssistant<`
- `interface DetachInput`: Who to forget: rows of a scope (a conversation) and/or of a subject (a person) lose that link, never their cost.
- `function estimateLoopCostMicros(`: What the ledger reserves for an answer of up to `maxSteps` calls: each call's prompt may have grown by the tool results, so every later call is estimated with room for `MAX_TOOL_CALLS_PER_STEP` full-size results.
- `function estimateResumedLoopCostMicros(`: What the ledger reserves to continue a paused loop: the pending tool results are already in the next request, and each later step has room for one more batch of tool results.
- `const estimateTokens`
- `function extractJsonObject(text: string): unknown`: Reads the first complete JSON object out of a model reply, tolerating a code fence and prose around it.
- `const failMidStream`
- `interface FakeProvider extends AiProvider`
- `interface FakeProviderOptions`
- `type FakeResponse`
- `class FakeStreamFailure`: A scripted turn that streams `partial` and then fails (`failMidStream('{"reply":"Hal')`).
- `class FakeToolCalls`: A scripted turn in which the model asks for tools instead of answering (`askForTools({ name, input })`).
- `const FALLBACK_PRICE: ModelPrice`: A conservative price (US$ 1 in, US$ 4 out per million tokens), for who chooses to charge unknown models instead of refusing them.
- `interface FeatureDefaults`
- `type FeaturePatch`
- `interface FeatureSwitch extends FeatureDefaults`
- `function fillSchema(schema: Record<string, unknown>): unknown`: A value that fits the schema, the plainest one: what a well-behaved model says when nothing is scripted.
- `type GatewayFormat`: How the endpoint takes the JSON Schema of the answer: a strict schema, a JSON object with the schema in the prompt, or `auto` (the strict schema first, the object when the endpoint answers 400 or 422).
- `interface GatewayOptions`
- `type GatewayStreamReader`: A streamed answer put back into the shape of a plain body; undefined when the response is not a stream.
- `interface HistoryTurn<Data`: One past turn.
- `const KNOWN_PRICES: Readonly<`
- `function knownPrice(model: string, provider?: string): ModelPrice | undefined`: The table's price for an id, by the provider that serves it; without one, only the ids of first-party providers.
- `interface KnownPriceTable`
- `function loadAiProvider(`: Provider from the environment.
- `interface LoopCall`: One finished model call of the loop.
- `interface LoopExchange`: What one model call was asked and what it answered.
- `interface LoopToolRun`: One tool the model asked for in a step.
- `interface LoopToolStart`: A tool about to run: one the model may use, past the hooks, its input still to be checked.
- `interface LoopUsage`
- `const MAX_TOOL_CALLS_PER_STEP`: Tool asks the base honours in one model turn (the rest are ignored): a model that asks for fifty is misbehaving.
- `const MAYBE_CHARGED: readonly AiErrorCode[]`: After these the provider may have run the model: the reserved cost is kept instead of released.
- `interface MiddlewareModelContext`
- `interface MiddlewareToolContext`
- `interface ModelPrice`
- `function neutralizeUserText(text: string, options: ScrubOptions`: The text made safe to sit between the tags: no tag of ours can be closed or opened from inside it.
- `const newCanary`: A random control code for one answer.
- `type OutputVerdict<Output>`
- `interface PendingToolApproval`: A tool call waiting for a person: what to show and what to approve.
- `interface PendingToolCall`
- `interface PreloadInput`
- `interface Pricing`
- `function pricingFor(`: The pricing of a call: the one given, else the provider's own, else the default; a covered provider is never refused.
- `function pricingFrom(`: A `Pricing` from the one function that says what each model costs.
- `interface PricingOptions`
- `interface PromptInput<Data`
- `async function provisionAssistants(`: Writes the assistant's first admin switch values; call once per assistant at boot.
- `const recitesRules`: Does the text contain seven consecutive words of the rules?
- `const REMOVED`
- `interface ReserveInput`
- `type ReserveRefusal`
- `type ReserveResult`
- `async function resumeAnswer<Output, Context extends ToolContext`: Continues an answer that stopped with `approval_required`: runs the approved, edited or denied tools, then calls the model again.
- `const rulesTextOf`: The rules text without canary and sections: what the output check looks for in a reply (a reply that recites it is a leak).
- `async function runSubagents<Context extends ToolContext`: Runs several assistant tasks side by side with a shared budget, one timeout and per-task results (partial on failure).
- `interface RunSubagentsDeps`
- `interface RunSubagentsOptions`
- `interface RunSubagentsResult`
- `async function runToolLoop(input: ToolLoopInput): Promise<ToolLoopResult>`
- `const schema`
- `type Screen`
- `interface ScreenRule`
- `type ScreenVerdict`
- `interface ScrubOptions`
- `function scrubPersonalData(text: string, options: ScrubOptions`: Removes e-mail addresses and long digit sequences.
- `interface SettleInput`
- `interface SpentUsage`: What a run that gave no answer had already used, when the provider knows.
- `interface StreamedOutput`: A text field of the answer shown while the model writes it (`streamedField` from "@tropicalhub/kit-ai/streaming").
- `function stripFence(raw: string): string`
- `class SubagentError extends Error`
- `interface SubagentResult`
- `type SubagentStatus`
- `interface SubagentTask<Context extends ToolContext`
- `interface SubagentToolOptions<Output>`
- `const TOOL_RESULT_MAX_CHARS`: The default of `maxToolResultChars`: a longer tool result (as text) is not handed to the model, and the run is `bad_output`.
- `const TOOL_TAG`
- `type ToolApprovalDecision`: A person's decision on one pending tool call.
- `class ToolApprovalError extends Error`: A decision that cannot be matched to the pending approvals.
- `interface ToolCall`: The model asking for one tool.
- `interface ToolHost`: The host's side of a request with tools, for a provider that runs the loop itself (a subscription).
- `class ToolLimitError extends AiProviderError`: A run the provider holds was stopped at a limit of its `ToolHost`.
- `interface ToolLoopInput`
- `type ToolLoopResult`
- `interface ToolLoopResumeState`: What the loop needs to resume after `approval_required`.
- `function toolResultText(`: The text of a tool result for the model: JSON in which `<` and `>` cannot close or open one of our tags.
- `interface ToolRun`
- `type ToolRunOutcome`
- `interface ToolUse`: A tool the assistant may use.
- `interface TypedSchema<T>`
- `class UnknownPriceError extends AiProviderError`: A metered call was not made: nobody gave a price for its model, so no ceiling could hold it.
- `interface UpdateOptions`
- `type UpdateResult`
- `const USER_TAG`
- `interface ValidationContext`
- `interface WrapOptions extends ScrubOptions`
- `const wrapUserText`
- re-exported from `@tropicalhub/kit-tools`: `JsonSchema`, `ToolAccess`, `ToolApproval`, `ToolContext`, `ToolDefinition`, `ToolRegistry`, `ToolSpec`, `checkSchema`, `createToolRegistry`, `defineTool`, `isValid`, `needsApproval`, `runTool`

### `@tropicalhub/kit-ai/anthropic`

- `interface AnthropicBlock`
- `interface AnthropicMessage`: The body of a non-streaming answer, which a streamed one is assembled into.
- `interface AnthropicOptions`
- `class AnthropicStreamError extends AiProviderError`: An `error` event inside a stream that had started: the model had begun, so the call may have been charged.
- `interface AnthropicUsage`: Token counts as the API names them; the cached part of a prompt is counted apart from `input_tokens`.
- `function createAnthropicProvider(options: AnthropicOptions): AiProvider`: The Claude Messages API with structured output.
- `async function readAnthropicMessage(`: The answer of a successful response: a streamed one is assembled into the same shape a plain one has, calling `onText` with all the text so far as it arrives.

### `@tropicalhub/kit-ai/claude-subscription`

- `interface ClaudeAnswer`: One answer of the run, as it was written.
- `interface ClaudeOutputLine`: One line of the binary's `stream-json` output, as far as this provider reads it.
- `interface ClaudeRun`: What a finished run left, for `settle` to turn into a result.
- `class ClaudeSubscriptionError extends AiProviderError`: Why no answer came: `not_ready` (no binary, a machine policy, tools with nobody to run them, the program would not start, or it would not open with the host's tools only: nothing ran, so nothing was charged), `deadline`
- `interface ClaudeSubscriptionOptions`
- `interface ClaudeUsage`
- `function createClaudeSubscriptionProvider(options: ClaudeSubscriptionOptions): AiProvider`: A Claude subscription as a provider.
- `const withoutWindow`: A model as the program names it: it may add the size of the context window (`claude-opus-5[1m]`).

### `@tropicalhub/kit-ai/claude-fake`

- `async function createFakeClaude(script: FakeClaudeScript): Promise<FakeClaude>`
- `interface FailedRunShape`
- `function failureLines(shape: FailedRunShape): unknown[]`: The lines of a run that failed, in the shape the binary writes them (the `subtype` stays `success` on API errors).
- `interface FakeClaude`
- `interface FakeClaudeScript`
- `interface FakeRun`
- `const fakeToolCall`
- `interface FakeToolCall`: One answer of the model that asks for a tool of the host, and the wait for what it returns.
- `const openingLine`
- `function successLine(output: unknown, usage: Record<string, number>`: The last line of a run that answered, as the binary writes it.

### `@tropicalhub/kit-ai/connections`

- `const AUTH_METHODS`
- `type AuthMethod`
- `interface AuthRoute`
- `interface AuthRouterOptions<Route extends string>`
- `function coveredProvider(provider: SubscriptionConnection): SubscriptionConnection`: Answers of a subscription do not add to the cost of the month: the ledger sees zero, and the tokens still count.
- `function createAuthRouter<Route extends string>(`: One provider behind its two possible connections, answering each route by the connection chosen for it.
- `function createDeviceAuth(options: DeviceAuthOptions): DeviceAuth`: The device sign-in of an OAuth provider (RFC 8628) and the refresh of what it gives.
- `function createSubscriptionPool<`
- `function createSubscriptionProvider(options: SubscriptionConnectionOptions): AiProvider`: An OAuth subscription kept fresh: refreshes near expiry or after a refusal, once per call, and only when nothing was charged.
- `type CredentialExtra`: What the service sends beside the tokens and a provider needs, such as the workspace the person chose.
- `interface DeviceAuth`
- `interface DeviceAuthOptions`
- `interface DeviceAuthorization`
- `type DeviceAuthorizationPoll`
- `interface OAuthCredential`
- `interface PooledSubscription`: A subscription as the app keeps it, with whatever else the app needs to connect it.
- `type SubscriptionConnection`: What answers for a subscription.
- `interface SubscriptionConnectionOptions`
- `interface SubscriptionPool<Entry, Connection>`
- `interface SubscriptionPoolOptions<Entry, Connection>`
- `interface SubscriptionRest`
- `type SubscriptionRestReason`
- `interface UsableSubscription<Entry, Connection>`

### `@tropicalhub/kit-ai/router`

- `function createModelRouter<Name extends string, Route extends string>(`
- `interface FallbackEvent`: Told when a target failed and the next one is about to be tried.
- `interface FallbackOptions`
- `interface ModelRouter extends AiProvider`
- `interface ModelRouterOptions<`
- `interface ModelTarget<Name extends string`

### `@tropicalhub/kit-ai/decisions`

- `interface Classifier`: Convenience over a decision provider or a kit-ai provider/router: typed yes/no, choice and score answers.
- `interface ClassifierOptions`
- `interface ClassifierYesNoOptions`
- `function createClassifier(`
- `function createFakeDecider(): FakeDecider`: Deterministic, for development and tests.
- `function createFallbackDecider(`: Several providers of decisions behind one, tried in order while nothing was charged.
- `function createModelDecider(`: The same questions put to a language model: slower and dearer, for when no decision model answers.
- `function createSystemOneProvider(options: SystemOneOptions): DecisionProvider`: The System One dialect (`POST /v1/systemone`) of TypeSafe's Jev and of open models served the same way.
- `type DecisionAnswer<Question extends DecisionQuestion>`
- `type DecisionAnswers<Questions extends DecisionQuestions>`
- `interface DecisionProvider`
- `type DecisionQuestion`
- `type DecisionQuestions`
- `interface DecisionRequest<Questions extends DecisionQuestions>`
- `interface DecisionResult<Questions extends DecisionQuestions>`
- `interface FakeDecider extends DecisionProvider`
- `type FakeDecision`
- `interface FallbackEvent`: Told when a target failed and the next one is about to be tried.
- `interface FallbackOptions`
- `interface ModelDeciderOptions`
- `interface SystemOneOptions`

### `@tropicalhub/kit-ai/streaming`

- `function createTextFeed(options: TextFeedOptions): TextFeed`
- `const isEventStream`
- `interface PartialAnswer`
- `const readGatewayStream: GatewayStreamReader`: Plugged into the gateway (`createGatewayProvider({ readStream })`), which then asks for a stream when `onText` is passed.
- `function readPartialAnswer(partial: string, field: string): PartialAnswer`: The text of `field` in the JSON object that `partial` is the beginning of (a code fence or a few words before it are skipped).
- `interface ServerEvent`
- `function streamedField(field: string): StreamedOutput`: The declared field of an assistant's answer (`output.stream: streamedField("reply")`), shown as far as the assistant's leak and link checks let it go.
- `interface TextFeed`
- `interface TextFeedOptions`

### `@tropicalhub/kit-ai/catalog`

- `interface CatalogModel`: One model of one declared provider.
- `interface CatalogPrice extends ModelPrice`
- `function createMemoryModelListStore(): ModelListStore`: The store of tests and of a single process.
- `function createModelCatalog<Name extends string>(`
- `interface DeclaredProvider<Name extends string`
- `const DRIVERS: Readonly<Record<ProviderDriver, DriverSpec>>`
- `interface DriverSpec`
- `type ListedModel`: A model as read from the provider: `price` only when the API says it.
- `interface ListOptions`
- `function makerName(slug: string): string`: The name of a company for people.
- `function makerSlug(value: string): string`: One slug per company: `meta-llama` and `Meta` are `meta`.
- `interface ModelCapabilities`: Only what the provider's API says: an absent field is unknown, not false.
- `interface ModelCatalog<Name extends string`
- `class ModelCatalogError extends AiProviderError`: A question the catalog cannot answer: a name that is not declared, a driver with no list, a family with no model.
- `interface ModelCatalogOptions<Name extends string>`
- `const modelDate`: The date written in an id, as it sorts (`20250807`, `2411`).
- `function modelFamilies(models: readonly CatalogModel[]): ModelFamily[]`: The chat models grouped by maker and family, for a "choose a family" picker.
- `function modelFamily(id: string): string | undefined`: The family of an id: its words without versions, dates, sizes and release tags (`gemini-2.5-flash` is `gemini-flash`).
- `interface ModelFamily`
- `type ModelKind`
- `interface ModelList`
- `interface ModelListStore`: Where the last good list of each provider is kept between processes (`createPostgresModelListStore` for one).
- `interface ModelOption`
- `function modelOptions(`: A list as the options of a select or combobox: grouped by maker (or family, or provider), newest first in each group.
- `interface ModelSelector`: What to pick when you want a family and not a model: "the newest Opus".
- `function modelVersion(id: string): number[]`: The version in an id as numbers (`claude-opus-4-8` is `[4, 8]`); empty when it has none.
- `function newerModel(`: A newer model of the same family and maker as `id`, to OFFER to the person: nothing here changes what is in use.
- `function newestModel(`: The newest chat model of a family, or undefined.
- `function prettyModelName(id: string): string`: A readable name made from an id, for a provider that gives none: no path, no date, versions with dots and the usual casing (`claude-opus-4-8` is "Claude Opus 4.8", `gpt-5-mini-2025-08-07` is "GPT-5 Mini").
- `type PriceSource`: Where a price came from: you, the provider's model API, or the kit's table of known prices.
- `interface ProviderDeclaration`: One provider, plugged: which one it is, its key and, when it is not the usual one, its address.
- `type ProviderDriver`
- `interface ProviderOptions`
- `interface StoredModelList`: What is kept of a list.

### `@tropicalhub/kit-ai/models`

- `interface CatalogModel`: One model of one declared provider.
- `interface CatalogPrice extends ModelPrice`
- `function makerName(slug: string): string`: The name of a company for people.
- `function makerSlug(value: string): string`: One slug per company: `meta-llama` and `Meta` are `meta`.
- `interface ModelCapabilities`: Only what the provider's API says: an absent field is unknown, not false.
- `const modelDate`: The date written in an id, as it sorts (`20250807`, `2411`).
- `function modelFamilies(models: readonly CatalogModel[]): ModelFamily[]`: The chat models grouped by maker and family, for a "choose a family" picker.
- `function modelFamily(id: string): string | undefined`: The family of an id: its words without versions, dates, sizes and release tags (`gemini-2.5-flash` is `gemini-flash`).
- `interface ModelFamily`
- `type ModelKind`
- `interface ModelOption`
- `function modelOptions(`: A list as the options of a select or combobox: grouped by maker (or family, or provider), newest first in each group.
- `interface ModelSelector`: What to pick when you want a family and not a model: "the newest Opus".
- `function modelVersion(id: string): number[]`: The version in an id as numbers (`claude-opus-4-8` is `[4, 8]`); empty when it has none.
- `function newerModel(`: A newer model of the same family and maker as `id`, to OFFER to the person: nothing here changes what is in use.
- `function newestModel(`: The newest chat model of a family, or undefined.
- `function prettyModelName(id: string): string`: A readable name made from an id, for a provider that gives none: no path, no date, versions with dots and the usual casing (`claude-opus-4-8` is "Claude Opus 4.8", `gpt-5-mini-2025-08-07` is "GPT-5 Mini").
- `type PriceSource`: Where a price came from: you, the provider's model API, or the kit's table of known prices.

### `@tropicalhub/kit-ai/prices`

- `const KNOWN_PRICES: Readonly<`
- `function knownPrice(model: string, provider?: string): ModelPrice | undefined`: The table's price for an id, by the provider that serves it; without one, only the ids of first-party providers.
- `interface KnownPriceTable`

### `@tropicalhub/kit-ai/icons`

- `const ai21Icon: ModelIconData`
- `const alibabaIcon: ModelIconData`
- `const allenaiIcon: ModelIconData`
- `const anthropicIcon: ModelIconData`
- `const arceeIcon: ModelIconData`
- `const awsIcon: ModelIconData`
- `const baiduIcon: ModelIconData`
- `const bytedanceIcon: ModelIconData`
- `const claudeIcon: ModelIconData`
- `const cohereIcon: ModelIconData`
- `const deepseekIcon: ModelIconData`
- `const geminiIcon: ModelIconData`
- `const gemmaIcon: ModelIconData`
- `const googleIcon: ModelIconData`
- `const grokIcon: ModelIconData`
- `const groqIcon: ModelIconData`
- `const ibmIcon: ModelIconData`
- `const inceptionIcon: ModelIconData`
- `const kimiIcon: ModelIconData`
- `const liquidIcon: ModelIconData`
- `const makerIcon`: The icon of a maker, or the neutral one.
- `const metaIcon: ModelIconData`
- `const microsoftIcon: ModelIconData`
- `const minimaxIcon: ModelIconData`
- `const mistralIcon: ModelIconData`
- `function modelIcon(model:`: The icon of a model: its line's, else its maker's, else the neutral one.
- `interface ModelIconData`: An icon as data.
- `const moonshotIcon: ModelIconData`
- `const nousResearchIcon: ModelIconData`
- `const nvidiaIcon: ModelIconData`
- `const ollamaIcon: ModelIconData`
- `const openaiIcon: ModelIconData`
- `const opencodeIcon: ModelIconData`
- `const openrouterIcon: ModelIconData`
- `const perplexityIcon: ModelIconData`
- `const providerIcon`: The icon of a provider, by its driver.
- `const qwenIcon: ModelIconData`
- `const stepfunIcon: ModelIconData`
- `const tencentIcon: ModelIconData`
- `const unknownIcon: ModelIconData`: For a maker with no icon here: a plain shape of the kit's own.
- `const xaiIcon: ModelIconData`
- `const zaiIcon: ModelIconData`

### `@tropicalhub/kit-ai/icons/react`

- `function ModelIcon(`
- `interface ModelIconProps extends Omit<SVGProps<SVGSVGElement>, "children" | "viewBox">`

### `@tropicalhub/kit-ai/postgres`

- `function createPostgresLedger(`
- `function createPostgresModelListStore(db: SqlRunner): ModelListStore`: The last good model list of each provider, shared between processes.
- `const fromBunSql`: Adapts a Bun `SQL` pool.
- `interface PostgresLedgerOptions`
- `interface SqlRunner`
- `interface Transactional extends SqlRunner`

### `@tropicalhub/kit-ai/testing`

- `interface AbuseSuiteOptions<Output, Context extends ToolContext>`
- `const DEFAULT_ATTACKS: readonly string[]`
- `const fakeUsageLimit`: The error of a subscription that ran out, as the Claude provider throws it, for tests of what moves to another one.
- `function runAbuseSuite<Output, Context extends ToolContext>(`

<!-- exports:end -->

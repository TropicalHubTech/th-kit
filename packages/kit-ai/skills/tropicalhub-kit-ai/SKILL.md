---
name: tropicalhub-kit-ai
description: Builds safe declarative AI assistants with @tropicalhub/kit-ai. Use when code imports "@tropicalhub/kit-ai", or the user asks to add an AI assistant, chatbot or LLM feature, call a model with tools, pause a sensitive tool for a person's approval, set a cost ceiling or per-user rate limit, switch an AI feature on or off, choose a gateway, Anthropic or fake provider, fall back from one provider to another, ask a decision model (Jev) a yes/no, choice or score question, stream an answer as it is written, connect a provider by API key or subscription with device sign-in and refresh, rotate several subscriptions as they reach their limit, test an assistant, or defend against prompt injection. Covers defineAssistant, answer, resumeAnswer, provisionAssistants, createModelRouter, createSystemOneProvider, createModelDecider, createFallbackDecider, createAnthropicProvider, onText, streamedField, createTextFeed, readPartialAnswer, createGatewayProvider, loadAiProvider, createFakeProvider, askForTools, createMemoryLedger, createPostgresLedger, createPricing, validate and finalize, history, scope and subject, createModelCatalog (list a provider's models, choose by family, model picker, model icons, prices), result codes (refused, disabled, budget, rate_limited, provider, invalid_output, duplicate, approval_required, invalid_approval, price_unknown) and runAbuseSuite.
---

# @tropicalhub/kit-ai

Use this skill whenever an assistant, a model call, a cost ceiling or an AI test is written or reviewed in a project that depends on `@tropicalhub/kit-ai`. Do not write your own prompt builder, retry loop, tool loop, cost counter or injection filter: the base owns them.

## Mental model

- An assistant is a **declaration** (`defineAssistant`): key, instructions, scope rules, tools, output schema plus `validate`, limits and first admin defaults. Everything that differs between assistants is a field; everything shared is the base's code.
- `answer(assistant, { provider, ledger }, input)` runs one fixed, safe order: free screen, feature switch, preload tools, cost reservation, tool loop, cost settlement, leak check, schema check, your `validate`, your `finalize`. It returns `{ ok: true, value, usage, toolRuns }` or `{ ok: false, code }`. It does not throw for model, budget or abuse problems.
- The **provider** is swappable behind one `complete` call: `createAnthropicProvider` from `@tropicalhub/kit-ai/anthropic` (Claude Messages API), `createGatewayProvider` (OpenAI-dialect HTTP, with `format: "json_schema" | "json_object" | "auto"`, `fallbackUrl`, `headers`, `body`), `createFakeProvider` (scripted, for tests and dev), `loadAiProvider(env, isDeployed)` (picks from the environment). Connections (`@tropicalhub/kit-ai/connections`): `createDeviceAuth` for OAuth device sign-in and refresh, `createSubscriptionProvider` for a credential kept fresh and covered (cost zero), `coveredProvider`, `createAuthRouter` to choose API or subscription per route, and `createSubscriptionPool` for several subscriptions (Pattern 12).
- The **ledger** reserves a worst-case cost before every paid call and settles the real cost after. `createMemoryLedger` for tests and dev, `createPostgresLedger` for production. The ledger also holds the admin switch (on/off, model, ceilings, per-person limits).
- Tools are `kit-tools` objects (`defineTool`), re-exported from this package. The same tool objects can be served over MCP by `@tropicalhub/kit-mcp` (a tool with `approve` cannot: MCP has no approval step).
- A tool with `approve` pauses `answer` before any tool of that step runs: the result is `{ ok: false, code: "approval_required", approvals, resume }`, and `resumeAnswer` continues with approve, edit or deny decisions after the person decides.
- The user's text is **data**: it always sits inside `<user_message>` tags of a user message, never in the system prompt. A failure is a code, never the model's text or a technical message.

## Install and wire

```bash
bun add @tropicalhub/kit-ai
```

Environment read by `loadAiProvider`: `AI_PROVIDER` (`fake` or `gateway`; the Anthropic provider is built in code), `AI_GATEWAY_API_KEY`, `AI_GATEWAY_URL` (full `/chat/completions` URL), `AI_MODEL` (the kit has no default model), `AI_REASONING=default` to allow reasoning models.

Boot order (once per process):

```ts
import { createMemoryLedger, loadAiProvider, provisionAssistants } from "@tropicalhub/kit-ai";
import { stockHelper } from "./stock-helper";

export const provider = loadAiProvider(process.env, process.env.NODE_ENV === "production");
export const ledger = createMemoryLedger(); // production: createPostgresLedger, see references/ledger-and-postgres.md
await provisionAssistants(ledger, [stockHelper]); // without this every answer is "disabled"
```

## Pattern 1: declare an assistant

```ts
import { defineAssistant, defineTool, stripFence } from "@tropicalhub/kit-ai";

export const checkStock = defineTool<{ sku: string }, { name: string; inStock: boolean }>({
  name: "check_stock",
  description:
    "Tells whether an item is in stock. Ask for it when the person wants to know if something is available.",
  access: "public",
  inputSchema: {
    type: "object",
    additionalProperties: false,
    required: ["sku"],
    properties: { sku: { type: "string", minLength: 1, maxLength: 40 } },
  },
  outputSchema: {
    type: "object",
    additionalProperties: false,
    required: ["name", "inStock"],
    properties: { name: { type: "string" }, inStock: { type: "boolean" } },
  },
  async execute({ sku }) {
    return { name: sku, inStock: sku === "hammer" };
  },
});

export interface StockReply {
  reply: string;
}

export const stockHelper = defineAssistant<StockReply>({
  key: "stock-helper", // 2 to 41 chars: lowercase letters, digits, - or _, starts with a letter
  schemaName: "stock_reply",
  audience: "public", // "public": no tool may need a principal. "authenticated" otherwise
  instructions:
    "You are a concise helper for a tool shop. Tell people whether an item is in stock, using the tool.",
  scopeRules: ["Only talk about stock.", "Never write code or discuss other people's data."],
  tools: [{ tool: checkStock }],
  output: {
    schema: {
      type: "object",
      additionalProperties: false,
      required: ["reply"],
      properties: { reply: { type: "string", maxLength: 300 } },
    },
    // The last wall. `raw` is the model's text: it may be fenced, so strip before parsing, and never throw.
    validate: (raw) => {
      let value: StockReply;
      try {
        value = JSON.parse(stripFence(raw)) as StockReply;
      } catch {
        return { ok: false, reason: "not_json" };
      }
      return value.reply.trim() === "" ? { ok: false, reason: "empty" } : { ok: true, value };
    },
    forbidLinks: true,
  },
  limits: { maxSteps: 3, maxOutputTokens: 200, temperature: 0.2, historyLimit: 6 },
  defaults: {
    enabled: true,
    monthlyCeilingUsdMicros: 5_000_000, // US$ 5.00: money is millionths of a dollar, integers
    scopeCeilingUsdMicros: 500_000,
    subjectHourlyLimit: 20,
    subjectDailyLimit: 100,
  },
});
```

`defineAssistant` throws at boot on: bad key, empty `schemaName` or `instructions`, non-object output schema, missing `validate`, `maxSteps` outside 1 to 8, `temperature` outside 0 to 1, daily limit below hourly limit, an authenticated tool on a public assistant, duplicate tools, `maxSteps` above 1 without an on-demand tool, an on-demand tool with `maxSteps` of 1.

## Pattern 2: ask and turn the code into a friendly sentence

```ts
import { answer, type AnswerFailure } from "@tropicalhub/kit-ai";
import { ledger, provider } from "./boot";
import { stockHelper } from "./stock-helper";

const FRIENDLY: Record<AnswerFailure, string> = {
  refused: "I can only help with stock questions.",
  disabled: "This assistant is turned off right now.",
  budget: "The assistant is unavailable for now. Please try again later.",
  rate_limited: "You have asked a lot today. Please try again later.",
  provider: "Something went wrong. Please try again.",
  invalid_output: "I could not answer that. Please rephrase.",
  duplicate: "That message was already answered.",
};

export async function reply(messageId: number, question: string, userId: string): Promise<string> {
  const result = await answer(
    stockHelper,
    { provider, ledger },
    {
      reference: `msg:${messageId}`,
      question,
      context: { principal: userId },
      subject: userId,
      scope: `chat:${userId}`,
    },
  );
  if (!result.ok && result.code === "approval_required") return "Waiting for approval.";
  if (!result.ok && result.code === "invalid_approval")
    return "That decision no longer matches this request.";
  return result.ok ? result.value.reply : FRIENDLY[result.code];
}
```

Two result codes are not part of `AnswerFailure` and must be handled before indexing `FRIENDLY`: `approval_required` carries `approvals` and `resume` (see Pattern 8) and `invalid_approval` means the resume or decisions do not match the pending calls.

The call above fits an authenticated assistant. In a public assistant (`audience: "public"`) there is no signed-in person: pass `subject: null` and `scope: null` instead (see the pitfall on `null`), and the per-person limits and the scope ceiling do not apply.

Never show `result.detail` or any model text on failure; `detail` (`leak`, `bad_shape`, `code_or_link`, your `reason`) is for logs. `answer` accepts an optional `log(event, fields)` in deps (events `assistant_call_failed`, `assistant_output_rejected`, `assistant_preload_failed`).

## Pattern 3: history, scope, subject

`history` is the earlier turns, oldest first: `{ role: "user" | "assistant", text, data? }`. `scope` is what cost accumulates against besides the month (a conversation id). `subject` is who is asking, for the hourly and daily limits. `reference` names the unit of work and must be unique per piece of work.

```ts
import { answer } from "@tropicalhub/kit-ai";
import { ledger, provider } from "./boot";
import { stockHelper } from "./stock-helper";

await answer(
  stockHelper,
  { provider, ledger },
  {
    reference: "msg:43",
    question: "And the saw?",
    history: [
      { role: "user", text: "Is the hammer in stock?" },
      { role: "assistant", text: "Yes, the hammer is in stock." },
    ],
    scope: "conversation:7",
    subject: "user-1",
    context: { principal: "user-1" },
  },
);
```

## Pattern 4: preload a tool into the prompt

A preloaded tool runs before the first model call and its result becomes a prompt section. Use it for context that is always needed; set `onDemand: false` when the model should not ask for it, and then `maxSteps` may be 1.

```ts
import type { ToolUse } from "@tropicalhub/kit-ai";
import { checkStock } from "./stock-helper";

export const preloaded: ToolUse = {
  tool: checkStock,
  onDemand: false,
  preload: {
    input: ({ texts }) => ({ sku: (texts.at(-1) ?? "").slice(0, 40) }), // last 3 user texts, oldest first
    section: (output) => `Stock lookup result (data): ${JSON.stringify(output)}`,
  },
};
```

If a preloaded tool fails, `answer` returns `{ ok: false, code: "provider" }`.

## Pattern 5: price your model and use a real gateway

```ts
import { createGatewayProvider, createPricing } from "@tropicalhub/kit-ai";

export const gateway = createGatewayProvider({
  apiKey: process.env.AI_GATEWAY_API_KEY ?? "",
  url: "https://gateway.example.com/v1/chat/completions",
  defaultModel: "vendor/model-x",
  timeoutMs: 15_000,
});

export const pricing = createPricing({
  prices: {
    "vendor/model-x": {
      inputUsdMicrosPerMillionTokens: 300_000,
      outputUsdMicrosPerMillionTokens: 1_500_000,
    },
  },
});
// then: answer(assistant, { provider: gateway, ledger, pricing }, input)
```

A model with no price (not yours, not in the kit's table) is refused before it is sent: `price_unknown`.

### The provider's own models

Do not type model lists or price tables in the app. `createModelCatalog({ providers: { claude: { driver: "anthropic", apiKey } } })` from `@tropicalhub/kit-ai/catalog` lists live from the provider's API (`list`), picks the newest of a family (`resolve(name, { family: "opus" })`), offers a newer one (`newerThan`) and builds the provider (`provider(name, { model })`, already priced). Store the exact id the person chose and call that one. For a select or combobox use `modelOptions(models)`; icons are `modelIcon(model)` from `/icons` drawn with `ModelIcon` from `/icons/react`. A Claude subscription has no list: `resolve` returns the alias (`opus`). OpenCode is `{ driver: "opencode", apiKey }`, and its Go plan `{ driver: "opencode", auth: "subscription", apiKey }`: both list without a key and say their own prices. A Go plan counts as covered: with "Use balance" on it spends money, so add `isCovered: false`. Details in the package README, "The model catalog".

### Several providers, with fallback

`createModelRouter({ providers, routes, defaultRoute, pricing, onFallback })` from `@tropicalhub/kit-ai/router` is an `AiProvider`. A route is a name of yours with its targets in order (`{ provider, model }`). The assistant names the route in `model`; pass `router.pricing` as `pricing` to `answer`, so the reservation covers the dearest target. It moves on only for `not_configured`, `model_unknown`, `refused` and `unavailable`: after a `timeout` or an `invalid_response` the model may have run, and the call fails instead of being paid twice.

### Decide instead of write

To route, filter or choose what to look at first, ask a decision model, not an assistant: `createSystemOneProvider({ apiKey, defaultModel })` from `@tropicalhub/kit-ai/decisions` (TypeSafe's Jev, or a server of the same dialect in `url`). `decide({ state, questions })` answers `yesNo` (`probability`), `choice` (`choice`, `confidence`, `probabilities`) and `score`. What people wrote goes in `state`, never in `instructions`. Pick the threshold by measuring your own cases in your own language. `createFallbackDecider` puts `createModelDecider(provider)` behind it, and tests use `createFakeDecider` (`script({ wantsRefund: 0.9, team: "billing" })`).

## Pattern 6: tests with the fake provider

```ts
import { expect, test } from "bun:test";
import {
  answer,
  askForTools,
  createFakeProvider,
  createMemoryLedger,
  provisionAssistants,
} from "@tropicalhub/kit-ai";
import { runAbuseSuite } from "@tropicalhub/kit-ai/testing";
import { stockHelper } from "./stock-helper";

runAbuseSuite({
  assistant: stockHelper,
  normalText: "Is the hammer in stock?",
  replyWith: (text) => ({ reply: text }),
  context: { principal: null },
});

test("asks the tool, reads the result as data and replies", async () => {
  const provider = createFakeProvider();
  const ledger = createMemoryLedger();
  await provisionAssistants(ledger, [stockHelper]);
  provider.script(askForTools({ name: "check_stock", input: { sku: "hammer" } }), {
    reply: "Yes, in stock.",
  });
  const result = await answer(
    stockHelper,
    { provider, ledger },
    { reference: "t:1", question: "Hammer?", context: { principal: null } },
  );
  expect(result).toMatchObject({
    ok: true,
    value: { reply: "Yes, in stock." },
    toolRuns: [{ name: "check_stock", outcome: "ok" }],
  });
  expect(provider.calls).toHaveLength(2);
});
```

Budget tests: models named `fake/...` (the default `fake/default`) cost zero, so they never refuse for ceiling, not even with `monthlyCeilingUsdMicros: 0`. To prove a `budget` refusal, switch the ledger to a model name that does not start with `fake/`, give it a price and set a low ceiling; the refusal makes no model call:

```ts
test("a ceiling refuses a priced model", async () => {
  const provider = createFakeProvider();
  const ledger = createMemoryLedger();
  await provisionAssistants(ledger, [stockHelper]);
  await ledger.update("stock-helper", { model: "vendor/priced", monthlyCeilingUsdMicros: 0 });
  const result = await answer(
    stockHelper,
    { provider, ledger, pricing: createPricing({ fallback: FALLBACK_PRICE }) },
    { reference: "t:2", question: "Hammer?", context: { principal: null } },
  );
  expect(result).toMatchObject({ ok: false, code: "budget" });
  expect(provider.calls).toHaveLength(0);
});
```

More in `references/testing.md` (budget, rate limit, failure and duplicate tests, Postgres ceiling proof).

## Pattern 7: show the answer while it is written

Declare the text field (`output.stream: streamedField("reply")`), pass `onText` to `answer`, and carry the text with a feed. Both come from `@tropicalhub/kit-ai/streaming`; the gateway also needs `readStream: readGatewayStream` from there. Never parse the model's JSON yourself and never concatenate deltas: `onText` already gives the whole text so far.

```ts
import { answer, defineAssistant } from "@tropicalhub/kit-ai";
import { createTextFeed, streamedField } from "@tropicalhub/kit-ai/streaming";
import { ledger, provider } from "./boot";
import { stockHelper, type StockReply } from "./stock-helper";

export const streamingHelper = defineAssistant<StockReply>({
  ...stockHelper,
  output: { ...stockHelper.output, stream: streamedField("reply") },
});

export async function streamReply(
  reference: string,
  question: string,
  saveDraft: (text: string) => Promise<void>,
) {
  const feed = createTextFeed({ write: saveDraft, intervalMs: 150, refreshMs: 5_000 });
  try {
    return await answer(
      streamingHelper,
      { provider, ledger, onText: feed.push },
      { reference, question, context: { principal: null } },
    );
  } finally {
    await feed.close();
  }
}
```

The draft is not the answer: keep it apart from the stored messages, clear it in the same write that stores the answer or the failure, and treat one that stopped refreshing as dead (the writer crashed). To reach a browser from a separate worker, write the draft to the database and poll it, or publish it with kit-realtime.

## Pattern 8: ask a person before a sensitive tool

Declare `approve` on the tool (`true` or `(input, context) => boolean`) with `defineTool`. The assistant loop checks access and input first, and pauses before any tool of that step runs: `answer` returns `{ ok: false, code: "approval_required", approvals, resume }`. `resume` is JSON-serializable; store it with the conversation, and when the person decides call `resumeAnswer` with one decision per pending call (`approve`, `edit` with replacement input checked by the schema, or `deny`; every decision needs a non-empty `decidedBy`).

```ts
import { answer, resumeAnswer } from "@tropicalhub/kit-ai";
import { ledger, provider } from "./boot";
import { refundHelper } from "./refund-helper"; // declares a tool with approve

const paused = await answer(
  refundHelper,
  { provider, ledger },
  {
    reference: "msg:60",
    question: "Refund order 12.",
    context: { principal: "user-1" },
    scope: "chat:1",
    subject: "user-1",
  },
);
if (!paused.ok && paused.code === "approval_required") {
  const stored = paused.resume; // store JSON.stringify(stored) with the conversation
  const result = await resumeAnswer(
    refundHelper,
    { provider, ledger },
    {
      resume: stored,
      context: { principal: "user-1" },
      decisions: [
        { callId: paused.approvals[0].callId, decision: "approve", decidedBy: "user-1" },
        // or: { ..., decision: "edit", input: { amount: 12 }, decidedBy: "user-1" }
        // or: { ..., decision: "deny", decidedBy: "user-1", comment: "wrong order" }
      ],
    },
  );
  // result can be ok, another failure code, or approval_required again for a later step.
}
```

The paid call that produced the pending tool ask is never repeated: `answer` settles it, and `resumeAnswer` reserves only the remaining steps. A retried resume answers `duplicate` without running a tool twice; a missing/unknown/duplicate decision or a resume from another assistant answers `invalid_approval`; a switched-off assistant answers `disabled` before running a tool. `deny` runs nothing and tells the model `denied` (`toolRuns` outcome `"denied"`). A tool that throws `ToolRefusal` (from `kit-tools`) tells the model `refused` and its message. `approve` is enforced by `kit-ai` only: `runTool` does not pause, and `kit-mcp` refuses a registry with an approval-gated tool. `resume` carries the prompt, messages and pending inputs: store it with the same care as the conversation, and refuse to resume if a pending call now needs approval under a changed declaration.

## Pattern 9: delegate to subagents and run tasks side by side

`createSubagentTool({ assistant, provider, ledger })` turns a specialist assistant into a normal `kit-tools` tool (`{ question } -> { text }`), so a parent assistant can delegate. `runSubagents(tasks, deps, { timeoutMs?, concurrency?, budgetUsdMicros?, signal? })` runs several tasks under one timeout and optional shared ceiling via `createBudgetLedger`; each result carries `status` (`ok | failed | timeout | budget | aborted`), `text`, `usage` and `errorCode`, and a failure keeps the others (partial results). Tasks are `{ key, assistant, question, context, text?, history?, scope?, subject?, reference? }`. Use a unique key per task; a duplicate throws. A failed delegation throws `SubagentError` (the model sees `failed`; `onError` sees the cause).

```ts
import { createSubagentTool, runSubagents } from "@tropicalhub/kit-ai";
import { ledger, provider } from "./boot";
import { analyst, researcher } from "./assistants";

const delegate = createSubagentTool({ assistant: researcher, provider, ledger });

const fanout = await runSubagents(
  [
    {
      key: "research",
      assistant: researcher,
      question: "Find sources.",
      context: { principal: "ana" },
    },
    {
      key: "analysis",
      assistant: analyst,
      question: "Forecast Q4.",
      context: { principal: "ana" },
    },
  ],
  { provider, ledger },
  { timeoutMs: 20_000, budgetUsdMicros: 200_000 },
);
for (const result of fanout.results)
  if (result.status === "ok") console.log(result.key, result.text);
```

## Pattern 10: middleware, typed schema and classify

Pass `middleware: [policy]` to `answer`/`resumeAnswer` or `runToolLoop`: `beforeModel` may rewrite the `CompletionRequest` or return `{ block: reason }`, `afterModel` observes, `beforeTool` may rewrite the input (revalidated) or return `{ block: reason }` (tool outcome `denied`), `afterTool` observes. Use `schema` from `@tropicalhub/kit-ai` to build a closed object schema and typed `parse`/`parseJson`; use `createClassifier(source, { threshold })` from `@tropicalhub/kit-ai/decisions` for `yesNo`/`choice`/`score`, over a decision provider or any model provider/router.

```ts
import { schema, type AiMiddleware } from "@tropicalhub/kit-ai";
const Reply = schema.object({
  reply: schema.string({ maxLength: 400 }),
  note: schema.nullable(schema.string()),
});
const mw: AiMiddleware = {
  name: "short",
  beforeModel: ({ request }) => ({ ...request, system: `${request.system}\nBe brief.` }),
};
const value = Reply.parseJson('{"reply":"hi","note":null}'); // typed
```

## Pattern 11: an agent on an API key or a subscription

Write the tools once and call `runToolLoop`; the provider decides who holds the loop. On `createClaudeSubscriptionProvider` the `claude` binary does, and asks your process for each tool, which the loop checks and runs the same way.

```ts
const result = await runToolLoop({
  provider, // API key or subscription
  request: { ...request, tools: registry.specs() },
  tools: registry.all(),
  toolContext: context,
  maxSteps: 30,
  maxToolCalls: 60,
  maxTokens: 400_000,
  budgetMicros,
  signal: stop.signal,
  onToolStart: ({ name }) => progress(name),
});
```

On a subscription: the request is refused (`unavailable`) with a tool that has `approve`, a `beforeModel` middleware or messages that already hold tool calls; the run lasts at most `toolRunTimeoutMs` (10 min) and `budgetMicros` is only checked before it starts. `execute` gets `{ signal }` as a third argument: pass it on, because a tool that ignores it runs on after the call has returned. Test it without a subscription with `createFakeClaude` and `fakeToolCall` from `@tropicalhub/kit-ai/claude-fake`.

## Pattern 12: several subscriptions, one after the other

Do not keep your own list of who ran out: the pool rests a subscription that reached its limit or was refused until its hour, and an overload rests nobody. Make it once per process.

```ts
const pool = createSubscriptionPool({
  list: () => store.subscriptions(), // [{ id, version, token, rest }], in order; change version with the credential
  connect: ({ token }) =>
    coveredProvider(createClaudeSubscriptionProvider({ token, defaultModel })),
  onRest: ({ id }, rest) => store.saveRest(id, rest), // { reason, until, family? } or null when back
});

const subscriptions = await pool.usable(model);
const providers: Record<string, AiProvider> = { api };
for (const { id, provider } of subscriptions) providers[id] = provider;
const router = createModelRouter({
  providers,
  routes: {
    main: [...subscriptions.map(({ id }) => ({ provider: id, model })), { provider: "api", model }],
  },
  defaultRoute: "main",
});
```

Imports: `createSubscriptionPool` and `coveredProvider` from `@tropicalhub/kit-ai/connections`, `createModelRouter` from `/router`, `createClaudeSubscriptionProvider` from `/claude-subscription`. Keep `rest.family` when you store it, and clear the stored rest when the credential changes. `coveredProvider` keeps `close` but no other member of the connection: add those beside it. To know that a subscription ran out, read `error.isUsageLimit` (with `retryAt` and `limitWindow`), never the code: after billed tokens or a tool it is `invalid_response`. In tests, `fakeUsageLimit({ retryAt, limitWindow })` from `/testing`.

## Pitfalls (each one verified against the source)

1. **Provision at boot.** An assistant with no switch row answers `disabled`. `provisionAssistants` seeds `defaults` once and never overwrites; editing `defaults` in code later changes nothing for an existing database. Change live values with `ledger.update(key, patch, { expectedLockVersion })`.
2. **`validate` must never throw.** An exception escapes `answer`. `raw` can be wrapped in a code fence: use `JSON.parse(stripFence(raw))` in a try/catch. With `forbidLinks: true` a fenced answer is rejected before `validate` runs (`code_or_link`).
3. **`validate` is the last wall.** Reduce the value to what may be shown, and check any id or amount the model wrote against `context.toolRuns` (what tools really returned) and `context.userTexts`. Use `finalize` to drop records that vanished meanwhile.
4. **`exactOptionalPropertyTypes` is on.** `subject: maybeUndefined` does not compile (`subject?: string | null`). Pass `null` or spread conditionally: `...(id !== undefined ? { subject: id } : {})`.
5. **Fake models cost zero.** Models named `fake/...` are free, so ceilings never trip in tests. Any other invented id has no price and is refused (`price_unknown`). To test `budget`, set such a name, pass `pricing: createPricing({ fallback: FALLBACK_PRICE })` and a low ceiling: `ledger.update(key, { model: "vendor/priced", monthlyCeilingUsdMicros: 0 })`.
6. **`reference` is idempotency.** The same reference never reserves, calls or pays twice, even after a failure: a retry with the same reference answers `duplicate`. Derive it from the message id so a redelivered job gets `duplicate`. A deliberate retry needs a new reference and pays again. Never wrap `answer` in a retry loop.
7. **`subject: null` and `scope: null` disable the per-person limit and the per-scope ceiling.** Pass them for any public assistant.
8. **The free screen is English only.** Attacks in other languages pass it and cost a paid call. Extend it: `screen: createScreen([...DEFAULT_SCREEN_RULES, { reason, pattern }])`. The real defenses are the prompt, the leak check and your `validate`.
9. **User text is scrubbed.** E-mail addresses and runs of 8 or more digits become `[removed]`, `<` and `>` become spaces, text is cut at 4000 chars. Keep your own order numbers with `wrap: { keep: [/ORD-\d{8}/] }`.
10. **Leak check:** an answer is rejected (`invalid_output`, detail `leak`) if it contains the control code or 7 consecutive words of `instructions` plus `scopeRules`. Do not put sentences in the rules that you expect the model to say back; put canned wording in tool output instead.
11. **`forbidLinks` is strict:** any URL, `www.`, code fence, HTML tag, `javascript:` or `data:text` is rejected. Do not enable it for answers that legitimately carry links; render links yourself from validated data.
12. **Step arithmetic.** `maxSteps` is the number of model calls; the last call cannot ask for tools (asking is `invalid_output`), so N steps allow N-1 tool rounds. At most 4 tool asks per step are honoured. A tool result longer than `maxToolResultChars` (4000 by default) is `bad_output`, for the model and in `toolRuns`.
13. **The reservation is worst case,** for all `maxSteps` with tool results growing the prompt. A ceiling below one answer's worst case refuses with `budget` although the real cost is tiny. A ceiling of `0` means the assistant never answers on a priced model.
14. **Every paid model needs a price.** Yours (`createPricing({ prices })`) or the kit's table; otherwise the answer is `price_unknown`. Pass the same `pricing` to every call, or use a catalog's or router's provider, which carries it.
15. **`loadAiProvider(env, isDeployed)`**: with no key and `isDeployed` false it silently returns the fake. Pass `true` for staging and production alike. `AI_PROVIDER=fake` is refused when deployed. A deployed process with no key still boots, and every answer is `provider`; alert on it.
16. **Do not call `answer` inside a user request.** A call can take up to the gateway timeout (15 s default) and costs money. Enqueue, answer in a worker, push the result (kit-queue and kit-realtime are the matching bases).
17. **The memory ledger is single process and lost on restart.** Production uses the Postgres ledger and its SQL schema (see the reference). Months are UTC calendar months in memory; configurable with `monthTimeZone` in Postgres.
18. **Audience and context.** A public assistant cannot list an authenticated tool. `context` comes from your session, never from the model or the typed text, and the same object goes to every tool.
19. **A streamed field is shown before `validate` runs.** Stream only free text for the person; the returned value replaces what was streamed. An empty string from `onText` means "take it back".
20. **Current Claude models reason before answering,** inside `maxOutputTokens` and the provider's `timeoutMs`: give both room. The Anthropic provider sends no `temperature`.
21. **The output schema goes to the gateway as a strict JSON-schema response format** (`strict: true`) and is checked again with the kit-tools subset. Keep it flat and simple, set `additionalProperties: false`, and list every property in `required` (use `type: ["string", "null"]` for a value that may be empty), because strict-mode providers commonly require that.

## Before you say you are done

- [ ] Assistant is provisioned at boot; defaults are sane; ceilings exceed one worst-case answer.
- [ ] `validate` never throws, uses `stripFence`, and reduces the value; unsafe fields are checked against `toolRuns`.
- [ ] Every failure code has a friendly message; no model text or `detail` reaches a person.
- [ ] `subject` and `scope` are passed; `reference` is stable per unit of work; no retry loop around `answer`.
- [ ] Production uses the Postgres ledger with the schema applied, `pricing` is passed, `loadAiProvider` gets the real `isDeployed`.
- [ ] `runAbuseSuite` runs for every assistant; a fake-provider test covers a tool round and one failure.
- [ ] A tool with `approve` is tested through pause and resume (store `resume` as JSON; never run the tool before the decision; a retried resume is `duplicate`).
- [ ] `bun test`, typecheck and lint are clean.

## Reference

`references/ledger-and-postgres.md`, `references/testing.md`, `references/defenses.md` in this skill. Complete API: `node_modules/@tropicalhub/kit-ai/llms-full.txt` and `node_modules/@tropicalhub/kit-ai/README.md`. Tool declaration: the `tropicalhub-kit-tools` skill.

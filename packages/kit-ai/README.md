<div align="center">

# 🤖 @tropicalhub/kit-ai

**Declare an AI assistant. The kit brings the loop, the cost ceiling and the defenses.**

[![npm version](https://img.shields.io/npm/v/@tropicalhub/kit-ai?color=cb3837&logo=npm)](https://www.npmjs.com/package/@tropicalhub/kit-ai)
[![license: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](https://opensource.org/licenses/MIT)
[![TypeScript](https://img.shields.io/badge/TypeScript-ready-3178c6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Bun](https://img.shields.io/badge/Bun-native-f9f1e1?logo=bun&logoColor=black)](https://bun.sh)

</div>

---

## ✨ Why

- 📝 **An assistant is a declaration.** Persona, tools, answer shape and limits are data. The loop, the screening and the order of the steps are the kit's code, never copied between features.
- 💸 **Costs cannot run away.** Every paid call is reserved in a ledger before it is made and settled after. Monthly, per-scope and per-person ceilings hold even with concurrent workers.
- 🛡️ **Text from users is data, never instructions.** Questions are wrapped in `<user_message>`, tool results in `<tool_result>`, and the reply is checked for leaks, links and schema before it reaches anyone.
- 🧑‍🤝‍🧑 **Subagents run side by side.** `runSubagents` fans tasks out to specialist assistants under one shared budget, one timeout and partial results; `createSubagentTool` exposes an assistant as a `kit-tools` tool; `createBudgetLedger` gives any group one ceiling.
- ✋ **Sensitive tools wait for a person.** A tool declares `approve`; `answer` pauses before any tool of that step runs and returns `approval_required` with the pending calls and a serializable `resume`. `resumeAnswer` continues with approve, edit or deny, without repeating a paid call or charging twice.
- 🧪 **Test without a model.** A scriptable fake provider and a ready-made abuse suite prove the defenses for your own declaration.
- 🌊 **The answer can be watched being written.** Every provider streams, the tool loop takes back what a failed or superseded call showed, and one string field of the structured answer can be shown before the JSON is complete.
- 📚 **Models come from the provider.** Plug a driver and a key and list what its API offers, with readable names, prices with their source and icons.
- 🔌 **Provider is swappable.** The Claude Messages API or an OpenAI-dialect gateway over plain `fetch`, no SDK and no built-in model: you choose.

## ⚡ Performance

The tool loop adds <!-- bench:ai.loop.overheadPerStepMicros -->0.84 µs per tool step; a full answer, with defenses, reservation and settlement, costs <!-- bench:ai.loop.fullAnswerMicros -->6.5 µs of your CPU.

| What                               | Measured                                                |
| ---------------------------------- | ------------------------------------------------------- |
| Overhead on a plain answer         | <!-- bench:ai.loop.plainAnswerOverheadMicros -->0.48 µs |
| Overhead per tool step             | <!-- bench:ai.loop.overheadPerStepMicros -->0.84 µs     |
| Full `answer` call (memory ledger) | <!-- bench:ai.loop.fullAnswerMicros -->6.5 µs           |
| Size (gzip)                        | <!-- bench:size.sizes.kit-ai.gzipBytes /1000 -->16.6 KB |

The provider and the ledger are stubs: a model call takes hundreds of milliseconds and a real ledger adds its database round trips.

AMD Ryzen 5 4500 (12 threads), 32 GB, Bun 1.4.5, Linux; median of 3 runs on a machine checked for foreign load. Reproduce with `bun run bench` in the repository. Method and limitations: [docs/performance.md](https://github.com/TropicalHubTech/th-kit/blob/main/docs/performance.md).

## 📦 Install

```bash
bun add @tropicalhub/kit-ai
# or
npm install @tropicalhub/kit-ai
pnpm add @tropicalhub/kit-ai
```

## 🚀 Quick start

Declare a tool and an assistant, then answer one question against the fake provider (no key needed):

```ts
import {
  answer,
  askForTools,
  createFakeProvider,
  createMemoryLedger,
  defineAssistant,
  defineTool,
  provisionAssistants,
} from "@tropicalhub/kit-ai";

const checkStock = defineTool<{ sku: string }, { name: string; inStock: boolean }>({
  name: "check_stock",
  description: "Tells whether an item is in stock.",
  access: "public",
  inputSchema: {
    type: "object",
    additionalProperties: false,
    required: ["sku"],
    properties: { sku: { type: "string", minLength: 1, maxLength: 40 } },
  },
  outputSchema: {
    type: "object",
    required: ["name", "inStock"],
    properties: { name: { type: "string" }, inStock: { type: "boolean" } },
  },
  async execute({ sku }) {
    return { name: sku, inStock: sku === "hammer" };
  },
});

const stockHelper = defineAssistant<{ reply: string }>({
  key: "stock-helper",
  schemaName: "stock_reply",
  instructions:
    "You are a concise helper for a tool shop. Tell people whether an item is in stock, using the tool.",
  scopeRules: ["Only talk about stock."],
  audience: "public",
  tools: [{ tool: checkStock }],
  output: {
    schema: {
      type: "object",
      additionalProperties: false,
      required: ["reply"],
      properties: { reply: { type: "string", maxLength: 300 } },
    },
    validate: (raw) => {
      const value = JSON.parse(raw) as { reply: string };
      return value.reply.trim() === "" ? { ok: false, reason: "empty" } : { ok: true, value };
    },
    forbidLinks: true,
  },
  limits: { maxSteps: 3, maxOutputTokens: 200, temperature: 0.2, historyLimit: 6 },
  defaults: {
    enabled: true,
    monthlyCeilingUsdMicros: 5_000_000, // US$ 5.00 (money is in millionths of a dollar)
    scopeCeilingUsdMicros: 500_000,
    subjectHourlyLimit: 20,
    subjectDailyLimit: 100,
  },
});

const provider = createFakeProvider();
const ledger = createMemoryLedger();
await provisionAssistants(ledger, [stockHelper]); // call once per assistant at boot

provider.script(askForTools({ name: "check_stock", input: { sku: "hammer" } }), {
  reply: "Yes, the hammer is in stock.",
});

const result = await answer(
  stockHelper,
  { provider, ledger },
  { reference: "msg:42", question: "Is the hammer in stock?", context: { principal: null } },
);

if (result.ok) console.log(result.value.reply, result.usage.costMicros, result.toolRuns);
else console.log(result.code);
```

## 🧭 Core concepts

### 🔁 One answer, one safe order

`answer(assistant, deps, input)` always runs the same steps:

`screen (free)` → `switch on?` → `preload tools` → `reserve cost` → `tool loop` → `settle` → `leak check` → `schema` → your `validate` → your `finalize`

The result is `{ ok: true, value, usage, toolRuns }` or `{ ok: false, code }`:

| `code`              | Meaning                                                                 |
| ------------------- | ----------------------------------------------------------------------- |
| `refused`           | The free screen stopped an attack before any paid call                  |
| `disabled`          | The assistant's switch is off                                           |
| `budget`            | The monthly or per-scope ceiling would be crossed                       |
| `rate_limited`      | The person hit the hourly or daily limit                                |
| `provider`          | The model call failed (never repeated: a repeat would be charged twice) |
| `invalid_output`    | The reply failed the leak check, the schema or your `validate`          |
| `duplicate`         | The same `reference` was already answered                               |
| `approval_required` | A tool asks for a person's decision; carries `approvals` and `resume`   |
| `invalid_approval`  | The resume or the decisions do not match the pending calls              |
| `price_unknown`     | No price for the model: refused before anything was reserved or sent    |

A failure is always a code. The model's text and technical messages never reach the person: map each code to a friendly sentence in your app. `approval_required` is a pause, not an error: persist `resume` and call `resumeAnswer` when the person decides.

### 🎭 Declaring an assistant

| Field                           | What it does                                                                                                       |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `key`                           | Unique key: ledger feature, admin switch, log field                                                                |
| `instructions`, `scopeRules`    | Role, tone and what it never does. The kit adds its own defenses and a control code                                |
| `audience`                      | `"public"` (no tool may need a principal) or `"authenticated"`                                                     |
| `tools`                         | `[{ tool, preload?, onDemand? }]`: `preload` runs the tool before the first call and puts its result in the prompt |
| `output`                        | `schema` for the reply, `validate` as the last wall, optional `finalize`, `forbidLinks`, `stream`                  |
| `limits`                        | `maxSteps`, `maxOutputTokens`, `temperature`, `historyLimit`                                                       |
| `defaults`                      | First admin values: `enabled`, ceilings, per-person limits                                                         |
| `screen`, `wrap`, `historyNote` | Optional: custom screening, user-text wrapping, history notes                                                      |

`defineAssistant` refuses an incomplete or inconsistent declaration when the process starts (for example a public assistant using an authenticated tool).

### 🔌 Providers

```ts
import { createGatewayProvider, loadAiProvider } from "@tropicalhub/kit-ai";
import { createAnthropicProvider } from "@tropicalhub/kit-ai/anthropic";

// The Claude Messages API, with structured output
const claude = createAnthropicProvider({
  apiKey: process.env.ANTHROPIC_API_KEY ?? "",
  defaultModel: "claude-model-id",
  timeoutMs: 60_000, // the whole call, streaming included
  effort: "low",
});

// Explicit: any OpenAI-dialect /chat/completions endpoint, JSON-schema response format
const gateway = createGatewayProvider({
  apiKey: process.env.AI_GATEWAY_API_KEY ?? "",
  url: "https://gateway.example.com/v1/chat/completions",
  defaultModel: "your-model-id",
  timeoutMs: 15_000,
});

// Or from the environment: AI_PROVIDER (fake or gateway), AI_MODEL, AI_GATEWAY_API_KEY and AI_GATEWAY_URL
const provider = loadAiProvider(process.env, process.env.NODE_ENV === "production");
```

`loadAiProvider` uses the fake in development when no provider is named and no gateway key is set, and refuses `AI_PROVIDER=fake` in a deployed environment. A deployed environment without a key gets a provider whose every call fails friendly instead of stopping the process.

The gateway takes the dialect of the endpoint: `format: "json_schema"` (default), `"json_object"` for an endpoint that only accepts a JSON object (the schema goes in the prompt) or `"auto"` (the strict schema first, the object when the endpoint answers 400 or 422, remembered per model). `fallbackUrl` is tried when the first address refuses the key (401 or 403), `headers` adds headers asked once per call (a session id, for one), and `body` adds fields of the dialect (`thinking`, `reasoning_effort`).

The Anthropic provider sends no sampling parameters (current models reject them, so `temperature` has no effect there) and drops the schema keywords structured output rejects (`maxLength`, `minimum` and the like); `answer` still checks them. Current models reason before answering and that counts against `maxOutputTokens`: leave room for it.

**Prompt caching.** A request with tools, or with their results, asks for the 5-minute cache: one marker on the system prompt (which holds the tools too) and the automatic one, which follows the conversation as it grows. Each step of a loop then reads what the step before wrote. A single call without tools is sent unmarked. There is nothing to turn on, but keep the prefix still: a `beforeModel` that changes the system prompt, the tools or an earlier message makes every step write again, and pay for it. A loop that answers at once, without using its tools, pays the write (1.25 times the input) for nothing; a prompt under the model's minimum is not cached and costs as before.

The result says what the cache served and took (`cacheReadTokens`, `cacheWriteTokens`, both already inside `inputTokens`). `runToolLoop`, `answer` and the router charge them at their own rates. With a ledger of your own, use the `costMicros` of the loop, or hand the result of a call to the pricing: `pricing.costMicros(model, result.inputTokens, result.outputTokens, result)`. Without that last argument the whole prompt is charged as input.

### 📚 The model catalog

Plug a provider with one declaration (driver, key and, when it is not the usual one, address) and the kit brings the models its API lists, with readable names, the provider to talk to them and their prices. There is no typed list of models anywhere.

```ts
import { createModelCatalog, modelOptions } from "@tropicalhub/kit-ai/catalog";

const catalog = createModelCatalog({
  providers: {
    claude: { driver: "anthropic", apiKey: process.env.ANTHROPIC_API_KEY },
    router: { driver: "openrouter", apiKey: process.env.OPENROUTER_API_KEY },
    local: { driver: "ollama", isCovered: true }, // nothing is paid per call
    own: { driver: "openai-compatible", url: "https://models.example.com/v1" },
  },
});

const { models, isStale } = await catalog.list("claude"); // chat models; kind: "all" for the rest
const options = modelOptions(models); // [{ value, label, group, keywords, model }] for a combobox

const opus = await catalog.resolve("claude", { family: "opus" }); // the newest of the family
const provider = catalog.provider("claude", { model: opus.id }); // a kit provider, priced
```

Drivers: `anthropic`, `claude-subscription`, `openai`, `openrouter`, `gemini`, `groq`, `mistral`, `deepseek`, `xai`, `opencode`, `ollama` and `openai-compatible` (any address that speaks the OpenAI dialect). Each one is listed through its own model route and talked to in the dialect the kit already speaks; `provider()` takes `gateway`, `claude`, `effort` and `timeoutMs` for what a case needs beyond that. OpenAI models that only answer on the Responses API are listed but cannot be called.

#### OpenCode

`opencode` reads OpenCode's lists, with price, type, release date and maker. At OpenCode's own addresses they are public: no key is needed to list, and neither your key nor your `headers` are sent there; they go only with the calls. At a `url` of yours (your own gateway) the list is asked like any other, with both. `auth: "subscription"` is the Go plan: its own list and address, covered like the other subscriptions of the kit.

**A covered plan must not spend money.** OpenCode lets a plan go on into the pay-as-you-go balance ("Use balance"; Go Teams starts with it on). With it on, calls cost money with zero in the ledger and no ceiling: declare `isCovered: false`.

OpenCode asks a client for its own user agent, not the name of an SDK or HTTP library, and a stable `x-opencode-session` for each conversation, which routes it and reuses the prompt cache. `gateway.headers` replaces the headers of the declaration, so put them in again:

```ts
const apiKey = process.env.OPENCODE_API_KEY;
const headers = { "user-agent": "my-agent/1.0" };
const catalog = createModelCatalog({
  providers: {
    open: { driver: "opencode", apiKey, headers }, // pay per use
    go: { driver: "opencode", auth: "subscription", apiKey, headers }, // isCovered: false with "Use balance" on
  },
});
const provider = catalog.provider("go", {
  model: "glm-5.3",
  gateway: { headers: () => ({ ...headers, "x-opencode-session": conversationId }) },
});
```

OpenCode says Go is designed for OpenCode and other coding agents that send similar requests, and that it watches traffic for abuse: check that your app's use fits [its terms](https://opencode.ai/docs/go/) before pointing it at a plan. The models of the free tier are listed with price zero, but OpenCode's documentation says they only answer inside OpenCode.

A price that changes with the hour counts at its dearer value. One that changes on a date changes on that UTC day when it is asked, even from a list kept from before. Batch and service tiers are not asked for. **A condition or a cost key the kit does not know, or a price per second, image or character, leaves the model without a price**; so does an image, video or speech model whose text price is only part of the bill.

A model is JSON, safe to send to a browser: `id` (what to call), `provider`, `driver`, `kind`, `name`, `maker` and `makerName` (on an aggregator the maker is not the provider), `family`, `releasedAt`, `contextWindow`, `maxOutput`, `capabilities`, `price`, `isDeprecated`, `isAlias`. **What the API does not say is absent**, never guessed. The one exception is `kind`: where an API does not say what a model does, it is read from marks in the id (`embed`, `tts`, `whisper`, `image`), so a new line of non-chat models may show up as `chat`.

`name` is the provider's own, or one made from the id (`prettyModelName("gpt-5-mini-2025-08-07")` is `GPT-5 Mini`). The pure helpers (`modelOptions`, `modelFamilies`, `newestModel`, `newerModel`, `prettyModelName`) are also at `@tropicalhub/kit-ai/models`, which is safe to import in the browser. The kit ships no combobox: feed `modelOptions` to yours.

#### Choosing without typing a model name

Let the person pick a model, or a family and take its newest (`resolve`, or `modelFamilies(models)` for the picker). **Store the exact `id` you got and call that one**: nothing in the kit ever moves a project to another model. A new model shows up in the list by itself; `catalog.newerThan("claude", storedId)` returns it so you can offer the change. Calling `resolve({ family })` on every request is the opposite choice, "always the newest", and makes behaviour and cost change without a deploy.

#### The list is remembered

A list is read once and used for `ttlMs` (6 hours); `list(name, { refresh: true })` reads it now. When the provider is down you get the last good list with `isStale: true` and `error`, and the next try waits `retryMs`. Concurrent callers share one read. Failures with nothing to give are `AiProviderError` with the kit's codes; `ModelCatalogError.reason` says `unknown_provider`, `listing_unsupported` or `no_match`. To share lists between processes:

```ts
import { createPostgresModelListStore, fromBunSql } from "@tropicalhub/kit-ai/postgres";

// Schema in sql/ai-models.sql. Tests use createMemoryModelListStore(). No key is ever stored.
const store = createPostgresModelListStore(fromBunSql(sql));
```

After changing a key or an address call `catalog.forget(name)`.

#### A Claude subscription

The `claude` program has no command that lists models, so `list` refuses (`listing_unsupported`) and `resolve(name, { family: "opus" })` returns the program's own alias (`opus`, `sonnet`, `haiku`, `fable`), which it resolves to the newest model by itself. To pin a version, store the full model name (`claude-...`) and pass that as `model`. A project that also has an API key can list with an `anthropic` provider and call with the subscription.

#### 💲 Prices

A price is taken, in this order, from **you** (the declaration's `prices`, then the catalog's), from **the provider's API** (OpenRouter, xAI and OpenCode say it) and from **the kit's table** of known prices (`@tropicalhub/kit-ai/prices`), and `model.price.source` says which. With none, the model is listed without a price and **a call paid per use is refused before it is sent** (`UnknownPriceError`, code `price_unknown`). Subscriptions and `isCovered` providers cost zero and are never refused. The API's prices are read with the list; the first call reads it if nothing did.

```ts
createModelCatalog({
  providers: { claude: { driver: "anthropic", apiKey } },
  prices: {
    "a-new-model-id": {
      inputUsdMicrosPerMillionTokens: 3_000_000,
      outputUsdMicrosPerMillionTokens: 15_000_000,
    },
  },
});
```

The table is one file, [`src/prices.ts`](src/prices.ts), keyed by exact id, each provider with the official page it was read from and the date. **When a model comes out**: open that page, add the id with its price (and its long-context tier, if it has one), move `checkedOn` to today and release a patch. Never copy a price from memory or from another model. Your own `prices` cover the time in between. It holds list prices: discounts and batch rates are not in it. Cache rates are given for Anthropic, whose cached tokens the kit counts (`cacheReadUsdMicrosPerMillionTokens` and `cacheWriteUsdMicrosPerMillionTokens`, both optional, also inside `longContext`). A price without them, yours included, charges a cache read as plain input and a cache write as 1.25 times the input, so give them with your own price of a Claude model.

#### 🖼️ Icons

Provider and maker icons in `currentColor`, each one its own export, so a bundle carries only what it imports:

```tsx
import { claudeIcon } from "@tropicalhub/kit-ai/icons";
import { ModelIcon } from "@tropicalhub/kit-ai/icons/react";

<ModelIcon icon={claudeIcon} size={16} />; // decorative; give `title` when it stands alone
```

`modelIcon(model)`, `makerIcon(maker)` and `providerIcon(driver)` choose for a list (an unknown maker gets a neutral shape); they reach every icon, about 23 KB gzip (one icon alone is under 1 KB). The data needs no React (`viewBox` and `paths`), and React is an optional peer. The brand icons come from [lobe-icons](https://github.com/lobehub/lobe-icons) (MIT, see `THIRD_PARTY_NOTICES.md`); **names and logos are trademarks of their owners**.

### 🔀 Several providers, with fallback

A route is a name of yours with the models that serve it, in order of preference. An assistant names its route (`model`), and what answers it is decided in one place:

```ts
import { createModelRouter } from "@tropicalhub/kit-ai/router";

const router = createModelRouter({
  providers: { claude, gateway },
  routes: {
    fast: [{ provider: "claude", model: "small-claude-id" }],
    writer: [
      { provider: "claude", model: "large-claude-id" },
      { provider: "gateway", model: "vendor/model" }, // when Claude is out
    ],
  },
  defaultRoute: "fast",
  pricing, // prices of the models above, from createPricing
  onFallback: ({ route, from, to, code }) => log("ai_fallback", { route, from, to, code }),
});

const writer = defineAssistant({ ...stockHelper, key: "writer", model: "writer" });
await answer(writer, { provider: router, ledger, pricing: router.pricing }, input);
```

The next target is tried only when nothing was charged (`not_configured`, `model_unknown`, `refused`, `unavailable`). After a `timeout` or an `invalid_response` the model may have run, so the call fails instead of being paid twice. A target that failed is tried last for `cooldownMs` (30 s), so an outage does not cost its wait on every call. `router.pricing` reserves the price of the dearest model of a route; what is settled is the price of the one that served. The router is a plain `AiProvider`: a route name is also what the admin's switch may hold.

### 🔌 One provider, two ways to pay for it

A provider can answer through an API key, paid per use, or through a subscription already paid for. `@tropicalhub/kit-ai/connections` brings the parts that repeat in every app: a subscription that costs zero in the ledger, the device sign-in of an OAuth provider with its refresh, and a route table where each route chooses its connection.

```ts
import {
  createAuthRouter,
  createDeviceAuth,
  createSubscriptionProvider,
} from "@tropicalhub/kit-ai/connections";
import { createGatewayProvider } from "@tropicalhub/kit-ai";

// The device sign-in (RFC 8628) and the token refresh are one object.
const device = createDeviceAuth({
  authorizationUrl: "https://provider.example/oauth/device/code",
  tokenUrl: "https://provider.example/oauth/token",
  clientId: "your-app",
});

// A credential kept fresh: refreshes before expiring and after a refusal, once per call.
const subscription = createSubscriptionProvider({
  credential: savedCredential, // { accessToken, refreshToken, expiresAt }
  refresh: device.refresh,
  save: (credential) => store.save(credential),
  providerFor: (accessToken) =>
    createGatewayProvider({
      apiKey: accessToken,
      url: "https://provider.example/inference/v1/chat/completions",
      defaultModel: "your-default-model",
      format: "auto",
    }),
});

const api = createGatewayProvider({ apiKey, url: apiUrl, defaultModel: "your-default-model" });

// fast and strong may choose different connections; answers from the subscription cost zero.
const router = createAuthRouter({
  connections: { api, subscription },
  routes: {
    fast: { auth: "subscription", model: "small-model" },
    strong: { auth: "api", model: "large-model" },
  },
  defaultRoute: "fast",
  pricing,
});
```

Only the chosen connection answers; when it is not configured, the other answers if it is. `fallbackToOther` moves to the other on a failure that charged nothing. `coveredProvider` marks any provider whose answers a subscription already paid for, and keeps its `close`. Keep the credentials and the choice of each route in the app.

#### Several subscriptions, one after the other

`createSubscriptionPool` leaves a subscription alone from the moment it runs out, or is refused, until its hour. Make it once per process and ask it before each call:

```ts
import type { AiProvider, CompletionRequest } from "@tropicalhub/kit-ai";
import { createClaudeSubscriptionProvider } from "@tropicalhub/kit-ai/claude-subscription";
import { coveredProvider, createSubscriptionPool } from "@tropicalhub/kit-ai/connections";
import { createModelRouter } from "@tropicalhub/kit-ai/router";

const pool = createSubscriptionPool({
  list: () => store.subscriptions(), // [{ id, version, token, rest }], in the order to use them
  connect: ({ token }) =>
    coveredProvider(createClaudeSubscriptionProvider({ token, defaultModel: "claude-sonnet-5-6" })),
  onRest: ({ id }, rest) => store.saveRest(id, rest), // null: it is back
});

export async function complete(request: CompletionRequest) {
  const subscriptions = await pool.usable(request.model);
  const targets = subscriptions.map(({ id }) => ({ provider: id, model: request.model }));
  const providers: Record<string, AiProvider> = { api }; // your API key's provider
  for (const { id, provider } of subscriptions) providers[id] = provider;
  const router = createModelRouter({
    providers,
    routes: { main: [...targets, { provider: "api", model: request.model }] },
    defaultRoute: "main",
  });
  return router.complete({ ...request, model: "main" });
}
```

- **What rests one:** an error with `isUsageLimit` or `retryAt` (`reason: "limit"`), or a refusal (`"refused"`). An overload, a timeout and an answer that cannot be read rest nobody.
- **Until when:** the hour the provider said. Without one, or with one that has passed, `unknownRestMs` (1 hour). No hour further than 8 days ahead is believed: it counts as 8 days.
- **Families:** a window that ends in a family (`seven_day_opus`) rests only its models, so `usable("claude-sonnet-5-6")` still gives that subscription. A name says its Claude line wherever it holds it (`claude-opus-5-fast`, a cloud id with a prefix); a name that says none (`default`, `opusplan`) rests once it was itself told of the limit.
- **Storing:** `onRest` gets the widest rest in force (`{ reason, until, family? }`, `until` in epoch milliseconds). Keep `family` with it and return it as `rest` in `list`, so a restart does not ask before the hour. A name that says no family of its own (`default`, `opusplan`) may be asked once more after a restart. A rest is `null` once the subscription answers again or its `version` changes. The writes of one entry wait for each other, so keep `onRest` from hanging; one that failed goes to `onRestError` and is tried again at the next `usable` or the next answer, without a timer.
- **The list** is read at every `usable`. Change `version` whenever the credential changes, and clear the rest you stored with it: `connect` is called again, and a stored rest this process did not know for the credential before is taken as written for the new one. `usable` returns `{ id, provider, source, connection }`: `source` is your entry, `connection` what `connect` returned; its `close()`, when it has one, is called once it leaves the list. `coveredProvider` keeps `close` and nothing else beyond `AiProvider`: return the rest beside it (`{ ...coveredProvider(own), quota: () => own.quota() }`) and read it from `connection`.

#### The limit, in the error

`AiProviderError` carries `retryAt` (epoch milliseconds) and, for a subscription, `isUsageLimit` and `limitWindow` (`five_hour`, `seven_day`, `seven_day_opus`). The Claude subscription provider fills them from what the program rejected (not a window that paid extra usage goes on serving), the gateway and the Anthropic provider fill `retryAt` from the `Retry-After` of a 429, and `runToolLoop`, `answer` and the subagents hand them on. A failed subscription run also says the tokens it used in `spent`. A limit that arrives after tokens were billed or a tool ran is `invalid_response`, so the same question is not sent elsewhere: read `isUsageLimit`, not the code.

#### A sign-in that does not follow the letter

```ts
const auth = createDeviceAuth({
  authorizationUrl: "https://id.example.com/device/code",
  tokenUrl: "https://id.example.com/device/token",
  clientId: "your-client-id",
  body: "json", // default "form"
  headers: { "User-Agent": "your-app/1.0" },
  authorizationFields: { supports_org_scope: true },
  credentialFields: ["org_id"], // kept in credential.extra, also across refreshes
});

const subscription = createSubscriptionProvider({
  credential,
  refresh: (token) => auth.refresh(token),
  providerFor: (accessToken, extra) => {
    if (typeof extra.org_id !== "string") throw new Error("Connect this subscription again.");
    return connectWorkspace(accessToken, extra.org_id);
  },
  save,
});
```

While polling, 408, 429 and 5xx are `pending` (a 429 that says `slow_down` still grows the interval), and any other refusal throws `refused`. A service that stays busy is `pending` for ever: stop polling at the `expiresAt` that `start` gave. A refresh only fails with `refused` or `unavailable` (a timeout and a page instead of JSON included), so a fallback answers. The address to approve at is only taken over http or https.

### ⚖️ Models that decide

Some models write nothing: they read a state and answer closed questions with a probability, in a fraction of the time a language model takes. Use them to route, to filter and to choose what to look at first; what a person reads still comes from an assistant.

```ts
import {
  createFallbackDecider,
  createModelDecider,
  createSystemOneProvider,
} from "@tropicalhub/kit-ai/decisions";

const jev = createSystemOneProvider({
  apiKey: process.env.TYPESAFE_API_KEY ?? "",
  defaultModel: "jev-1.16.0",
});
const decider = createFallbackDecider([
  { name: "jev", provider: jev },
  { name: "claude", provider: createModelDecider(claude) }, // the same questions to a language model
]);

const { answers } = await decider.decide({
  state: { message: "The package arrived crushed." },
  questions: {
    wantsRefund: { type: "yesNo", instructions: "Does the customer ask for money back?" },
    team: {
      type: "choice",
      instructions: "Which team handles this message?",
      options: { billing: "Charges and refunds", shipping: "Delays and damage in transit" },
    },
  },
});
answers.wantsRefund.probability; // 0 to 1
answers.team.choice; // "billing" | "shipping"
```

There is a third kind, `score`, a place on a scale of described levels. Every answer is checked against what was offered before you see it. `url` points `createSystemOneProvider` to a server of your own that speaks the same dialect. The questions are answered apart from each other, so two of them may disagree; measure the threshold you act on with your own cases, in your own language. A decision is not reserved in the ledger: `costMicros` is there (given `pricing`) for you to record. Tests use `createFakeDecider`.

### 🪪 A Claude subscription

A subscription (`claude setup-token`) is served by the official `claude` binary, run in isolation: an empty configuration and working directory, a fixed environment with only the token, no built-in tools, settings, skills, MCP or memory of the machine. It refuses to run where an administrator's policy exists, since that can bring hooks and tools in. Whether a subscription may serve your product is the owner's call.

```ts
import { createClaudeSubscriptionProvider } from "@tropicalhub/kit-ai/claude-subscription";

const subscription = createClaudeSubscriptionProvider({
  token: process.env.CLAUDE_CODE_OAUTH_TOKEN ?? "",
  defaultModel: "claude-model-id",
  timeoutMs: 120_000,
});
```

With `onText` the answer streams as the model writes it. A missing binary and a machine policy are refused (`ClaudeSubscriptionError`, reason `not_ready`); the time limit and an abort by the caller are told apart (`deadline`, `aborted`). A call stopped by the output limit is cut at once instead of letting the binary ask three more times. `settle` turns the finished run (`lines`, `answers`, `isCut`) into your own result and errors; `effort`, `thinkingBudget`, `input` (images) and `isSameModel` adapt the call. Tests use `createFakeClaude` from `@tropicalhub/kit-ai/claude-fake`, a stand-in binary that records how it was run; the real one is never needed. Needs Bun.

#### Tools on a subscription

The same `runToolLoop` (and `answer`) runs an agent on either connection, with the tools written once. On a subscription the binary holds the loop and asks your process for each tool, which is checked against its schema and run by the loop as on an API key. A tool error goes back to the model and the run goes on.

```ts
import { createToolRegistry, defineTool, runToolLoop } from "@tropicalhub/kit-ai";

const readFile = defineTool<{ path: string }, { text: string }>({
  name: "read_file",
  description: "Reads a file of the project.",
  access: "public",
  inputSchema: {
    type: "object",
    additionalProperties: false,
    required: ["path"],
    properties: { path: { type: "string" } },
  },
  outputSchema: { type: "object", required: ["text"], properties: { text: { type: "string" } } },
  execute: async ({ path }) => ({ text: await projectFile(path) }),
});
const registry = createToolRegistry([readFile]);
const stop = new AbortController();

const result = await runToolLoop({
  provider: subscription, // or an API-key provider: nothing else changes
  request: { ...request, tools: registry.specs() },
  tools: registry.all(),
  toolContext: { principal: null },
  maxSteps: 30, // model calls
  maxToolCalls: 60,
  maxTokens: 400_000,
  budgetMicros: 2_000_000,
  signal: stop.signal,
  onToolStart: ({ name }) => showProgress(`running ${name}`),
  onToolRun: ({ name, outcome }) => showProgress(`${name}: ${outcome}`),
  onText: (text) => showProgress(text),
});
```

- The tools reach the binary over its own stdin and stdout, the way the official Agent SDK serves in-process tools: no port, no token, no second process. The run is ended before any tool if it opens with a tool or a server that is not yours.
- `maxToolCalls` and `maxTokens` end the run as `step_limit` and `budget`, on both connections. `budgetMicros` is checked before the run starts, not inside it. One answer of the model runs at most `MAX_TOOL_CALLS_PER_STEP` tools, as on an API key; here the ones past it are answered with an error.
- A tool result, as the model receives it, has at most `maxToolResultChars` characters (4,000 by default); a longer one is `bad_output`, in `toolRuns` too. Raise it for an agent that reads files, on either connection (a subscription takes up to 500,000), and give the same number to `estimateLoopCostMicros`.
- A run lasts at most `toolRunTimeoutMs` (10 minutes), not `timeoutMs`. It returns at that limit, or when you abort, without waiting for the running tool.
- `execute` gets a third argument, `{ signal }`, which aborts then, and also when the program takes the call back or ends: the running tool is still waited for, up to the limit, so the next one never starts beside it and `toolRuns` says what it did. No tool starts once its signal has aborted, on either connection.
- A tool that ignores the signal past the limit or your abort keeps running after the call has returned: whatever it writes afterwards is still written, its result is dropped and `toolRuns` says `failed`. Pass the signal to your slow work.
- A host that is killed takes the child and its temporary directory with it (Linux and macOS).
- The binary runs tools only from the start of a loop, so the request is refused there (`providerCode: "unavailable"`, and a router can answer it on an API key) when a tool has `approve`, when a middleware has `beforeModel` (it could not see the binary's model calls) or when `messages` already hold tool calls (they would run again): a loop that moved from an API key, or a resumed one. An interrupted run is not resumed.
- Once a tool has run, a failure is `timeout` or `invalid_response`, so no fallback runs your tools twice.
- `createFakeClaude({ lines: [openingLine, fakeToolCall("read_file", { path: "a.ts" }), successLine(answer)] })` plays such a run without a subscription.

### 🌊 Streaming the answer

Name the string field of the answer a person reads, and pass `onText`. What reads a stream comes from its own import, so a project that does not stream does not carry it:

```ts
import { answer, defineAssistant } from "@tropicalhub/kit-ai";
import { createTextFeed, streamedField } from "@tropicalhub/kit-ai/streaming";

const writer = defineAssistant<{ reply: string }>({
  ...stockHelper,
  output: { ...stockHelper.output, stream: streamedField("reply") },
});

// One write at a time, at most every 150 ms, always the newest text: a row, a socket, anything slower than the model.
const feed = createTextFeed({ write: (text) => saveDraft("msg:44", text), refreshMs: 5_000 });

const result = await answer(
  writer,
  { provider, ledger, onText: feed.push },
  { reference: "msg:44", question: "Is the saw in stock?", context: { principal: null } },
);
await feed.close(); // before storing the answer, so a late write cannot land after it
```

The Anthropic provider streams whenever `onText` is passed. The gateway streams once it is given the reader:

```ts
import { createGatewayProvider, loadAiProvider } from "@tropicalhub/kit-ai";
import { readGatewayStream } from "@tropicalhub/kit-ai/streaming";

const streaming = createGatewayProvider({ ...gatewayOptions, readStream: readGatewayStream });
const fromEnvironment = loadAiProvider(process.env, true, { readStream: readGatewayStream });
```

`onText` gets **all** the text so far, never a delta, so a lost update costs nothing and a new attempt simply replaces the old one. An empty string takes it back: a step that asked for a tool, a failed call, a rejected answer. The leak and link checks run on the text as it grows and its last words are held back until the field closes, so a recitation or a link is stopped before it is shown. `validate` only sees the whole answer: stream a free text for the person, never an id, an amount or a decision, and show the returned value when it arrives. Cost, limits and errors are exactly those of a call that does not stream.

`AnswerDeps.onToolRun(run)` is told about each tool call as it finishes (`callId`, `name`, `input`, `outcome`, `output`); `answer` and `resumeAnswer` both forward it. Without `answer`: `provider.complete(request, { onText })` streams the raw JSON, `runToolLoop({ ..., onText })` the same across tool steps, and `readPartialAnswer(raw, "reply")` reads a field out of it (`{ text, isComplete, fields }`, where `fields` holds what was written before it). `readPartialAnswer`, `createTextFeed` and `readServerSentEvents` come from `@tropicalhub/kit-ai/streaming`. A project that builds its own Messages API request (images, its own metering, its own errors) reads the answer, streamed or not, with `readAnthropicMessage(response, { onText })` from `@tropicalhub/kit-ai/anthropic`; text that arrives without its block announced still counts, and a listener that throws never breaks the read.

`createTextFeed` takes `now` and `timers` so a test can move time by hand, and `feed.latest()` is the text last pushed, written or not: read it when a call drops to keep what was shown. A text that changed is written at the interval even while a refresh of an unchanged one is waiting.

### 💰 The cost ledger

Money is **millionths of a US dollar** (integers). A call is reserved before it is made and settled with what it really cost, so a call in flight already counts against the ceilings. The reservation takes the whole prompt at the input price, or at the cache write price where that is dearer.

```ts
import { createMemoryLedger, createPricing } from "@tropicalhub/kit-ai";

const ledger = createMemoryLedger(); // tests and development (single process)

const pricing = createPricing({
  prices: {
    "your-model-id": {
      inputUsdMicrosPerMillionTokens: 300_000,
      outputUsdMicrosPerMillionTokens: 1_500_000,
    },
  },
});
// pass it as `{ provider, ledger, pricing }` to `answer`
```

`createPricing` looks in your `prices`, then in the kit's table of known first-party prices; models named `fake/...` are free. **A model with no price is refused before it is sent** (`price_unknown`), because a ceiling cannot hold a cost nobody knows: give its price, or opt into a made-up one with `createPricing({ fallback: FALLBACK_PRICE })`. A provider that carries its own prices (the catalog's, a router's, a covered one) is used when you pass no `pricing`.

For production, use the Postgres ledger (schema in `sql/ai-ledger.sql`, idempotent, shipped in the package). Reservation runs under an advisory lock per feature key and one per scope, so two workers never fight for the last cent:

```ts
import { SQL } from "bun";
import { createPostgresLedger, fromBunSql } from "@tropicalhub/kit-ai/postgres";

const sql = new SQL(process.env.DATABASE_URL ?? "");
const ledger = createPostgresLedger(fromBunSql(sql), { monthTimeZone: "America/Sao_Paulo" });
```

The ledger also supports admin switches (`getSwitch`, `update` with an optimistic `expectedLockVersion`) and `detach` to clear the links of an erased person or conversation while keeping the cost.

### 🧰 Tools and history

Tools come from [`@tropicalhub/kit-tools`](https://www.npmjs.com/package/@tropicalhub/kit-tools), and this package re-exports `defineTool`, `createToolRegistry`, `runTool`, `isValid`, `checkSchema` and the related types, so an assistant file needs one import. Pass earlier turns with `history` and a conversation or person with `scope` and `subject`:

```ts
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

<details>
<summary>🛡️ What the defenses do</summary>

- The user's text always sits inside `<user_message>` and never in the system prompt. Tool results sit inside `<tool_result>` with `<` and `>` neutralized.
- A paid call is never retried. A repeated `reference` calls the model once and then answers `duplicate`.
- The reply is checked for the control code, for recitation of your rules and (with `forbidLinks`) for code or links, then against the schema and your `validate`.
- Building blocks are exported if you need them: `createScreen`, `defaultScreen`, `wrapUserText`, `scrubPersonalData`, `containsCodeOrLink`, `createRecitationCheck` and more.

</details>

<details>
<summary>📖 Entry points</summary>

| Import                                    | Contents                                                                                                                                                                 |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `@tropicalhub/kit-ai`                     | `defineAssistant`, `answer`, `resumeAnswer`, `provisionAssistants`, gateway, fake, pricing, memory ledger, `runToolLoop`, screen and prompt guards, re-exported tool API |
| `@tropicalhub/kit-ai/catalog`             | `createModelCatalog`, `createMemoryModelListStore`, `ModelCatalogError`, everything in `models`                                                                          |
| `@tropicalhub/kit-ai/models`              | `modelOptions`, `modelFamilies`, `newestModel`, `newerModel`, `prettyModelName`: pure, safe in a browser                                                                 |
| `@tropicalhub/kit-ai/prices`              | `KNOWN_PRICES`, `knownPrice`                                                                                                                                             |
| `@tropicalhub/kit-ai/icons`               | Provider and maker icons as data, `modelIcon`, `makerIcon`, `providerIcon`                                                                                               |
| `@tropicalhub/kit-ai/icons/react`         | `ModelIcon`                                                                                                                                                              |
| `@tropicalhub/kit-ai/anthropic`           | `createAnthropicProvider` (Claude Messages API), `readAnthropicMessage`, `AnthropicStreamError`                                                                          |
| `@tropicalhub/kit-ai/claude-subscription` | `createClaudeSubscriptionProvider` (the `claude` binary, in isolation), `ClaudeSubscriptionError`                                                                        |
| `@tropicalhub/kit-ai/connections`         | `createAuthRouter`, `createDeviceAuth`, `createSubscriptionProvider`, `coveredProvider`                                                                                  |
| `@tropicalhub/kit-ai/claude-fake`         | `createFakeClaude`, `fakeToolCall`, `openingLine`, `successLine`, `failureLines`                                                                                         |
| `@tropicalhub/kit-ai/streaming`           | `streamedField`, `createTextFeed`, `readPartialAnswer`, `readGatewayStream`, `readServerSentEvents`                                                                      |
| `@tropicalhub/kit-ai/postgres`            | `createPostgresLedger`, `createPostgresModelListStore`, `fromBunSql`                                                                                                     |
| `@tropicalhub/kit-ai/testing`             | `runAbuseSuite`, `DEFAULT_ATTACKS`                                                                                                                                       |

</details>

### ✋ Tools that wait for approval

Declare `approve: true` or a predicate on the tool (`true`, `false` or `(input, context) => boolean` from `@tropicalhub/kit-tools`). `answer` pauses before any tool of the step runs and returns the pending calls:

```ts
// issueRefund is a defineTool declaration with input { amount: number } (see @tropicalhub/kit-tools).
const refund = defineTool<{ amount: number }, { refunded: number }>({
  ...issueRefund,
  approve: ({ amount }) => amount >= 100,
});

const paused = await answer(
  helper,
  { provider, ledger },
  {
    reference: "msg:50",
    question: "Refund order 12.",
    context: { principal: "user-1" },
    scope: "chat:1",
    subject: "user-1",
  },
);
if (!paused.ok && paused.code === "approval_required") {
  // paused.approvals: [{ callId, tool, title?, description, input }]
  // paused.resume is JSON-serializable: store it with the conversation.
  const result = await resumeAnswer(
    helper,
    { provider, ledger },
    {
      resume: paused.resume,
      context: { principal: "user-1" },
      decisions: [{ callId: paused.approvals[0].callId, decision: "approve", decidedBy: "user-1" }],
    },
  );
  // result is the same AnswerResult: ok, a failure code, or approval_required again.
}
```

Each pending call takes one decision: `approve` runs the original input, `edit` replaces the input (checked again by the tool schema, a bad edit becomes `bad_input` for the model) and `deny` runs nothing and tells the model the tool was denied (`outcome: "denied"`). A tool that throws `ToolRefusal` (from `kit-tools`) ends with `outcome: "refused"`, and the model is told its message. Every decision needs a non-empty `decidedBy`. The paused answer's model call is never repeated: it is settled for what it already spent, and `resumeAnswer` reserves only the remaining steps with a reference derived from the pause. Callers that retry the same resume get `duplicate` and no side effect; a decision list that is missing a call, names another one or belongs to another assistant answers `invalid_approval`. If the assistant was switched off meanwhile, it answers `disabled` before running a tool. At most one new approval pause happens per model step, and `resume` is a plain JSON value (store it, do not keep it only in memory); it carries the prompt, the messages so far and the pending inputs, so store it with the same care as the conversation. A call that did not need approval at pause time but whose declaration changed to need it before the resume is refused with `invalid_approval` instead of running. `approve` is enforced by this loop only: `runTool` does not pause, and `kit-mcp` refuses a registry with an approval-gated tool because MCP has no approval step.

### 🧑‍🤝‍🧑 Subagents and fan-out

`runSubagents(tasks, { provider, ledger, pricing?, log? }, { timeoutMs?, concurrency?, budgetUsdMicros?, signal? })` runs several `{ key, assistant, question, context, text?, history?, scope?, subject?, reference? }` tasks side by side. Each task still goes through `answer` (screen, ledger, defenses); results come in the declared order with `status` (`ok | failed | timeout | budget | aborted`), `text`, `value`, `usage`, `toolRuns` and `errorCode` — one failure or a timeout does not discard the others. With `budgetUsdMicros`, `createBudgetLedger(ledger, { limitUsdMicros })` puts every assistant's reservations and settlements against one shared ceiling. `createSubagentTool({ assistant, provider, ledger, name?, description?, access?, text?, timeoutMs? })` returns a `kit-tools` tool `{ question } -> { text }` so the parent model can delegate a self-contained question; a failed delegation throws `SubagentError(code, detail)` (hidden from the model as `failed`, told to the host through `onError`).

```ts
import { createSubagentTool, runSubagents } from "@tropicalhub/kit-ai";

const researcherTool = createSubagentTool({ assistant: researcher, provider, ledger });
const analysis = await runSubagents(
  [
    { key: "research", assistant: researcher, question: "Find the sources.", context },
    { key: "analysis", assistant: analyst, question: "Forecast the quarter.", context },
  ],
  { provider, ledger, pricing },
  { timeoutMs: 20_000, concurrency: 2, budgetUsdMicros: 200_000 },
);
```

### 🧩 Middleware, typed schema and classify

`AnswerDeps.middleware` (also `runToolLoop` middleware) is a list of `AiMiddleware` hooks: `beforeModel` can replace the request or return `{ block: reason }` (stops before the paid call, result `provider`), `afterModel` observes the completion, `beforeTool` can replace the input (revalidated by `runTool`) or `{ block: reason }` (tool outcome `denied`), and `afterTool` sees the real outcome. Hooks run in order; a throwing observer never breaks the answer.

```ts
import { schema, createClassifier, type AiMiddleware } from "@tropicalhub/kit-ai";
import { createModelDecider } from "@tropicalhub/kit-ai/decisions";

const policy: AiMiddleware = {
  name: "redact-log",
  beforeModel: ({ request }) => ({ ...request, system: `${request.system}\nKeep it short.` }),
  beforeTool: ({ tool, input }) =>
    tool.name === "issue_refund" ? { block: "not here" } : { input },
};

const Reply = schema.object({
  reply: schema.string({ maxLength: 400 }),
  tags: schema.array(schema.string()),
  note: schema.nullable(schema.string()),
});
// Reply.schema for defineAssistant/output, Reply.parse(value) or Reply.parseJson(raw) typed.

const classifier = createClassifier(createModelDecider(provider), { threshold: 0.7 });
const spam = await classifier.yesNo(comment, "Is this comment spam?");
const team = await classifier.choice(comment, "Which team handles it?", {
  billing: "Charges",
  shipping: "Deliveries",
});
const urgency = await classifier.score(comment, "How urgent is it?", ["low", "medium", "high"]);
```

`createClassifier` takes a `DecisionProvider` or any `AiProvider`/router (wrapping it with `createModelDecider`); it is a thin typed helper over `decide` (the decision set stays in `@tropicalhub/kit-ai/decisions`).

## 🤝 Pairs well with

- 🧰 [`@tropicalhub/kit-tools`](https://www.npmjs.com/package/@tropicalhub/kit-tools): the tool declaration this package runs.
- 🔌 [`@tropicalhub/kit-mcp`](https://www.npmjs.com/package/@tropicalhub/kit-mcp): serve the same tools over MCP.
- 📡 [`@tropicalhub/kit-realtime`](https://www.npmjs.com/package/@tropicalhub/kit-realtime): push the answer to the browser over WebSocket.
- 📬 [`@tropicalhub/kit-queue`](https://www.npmjs.com/package/@tropicalhub/kit-queue): run answers as background jobs.

## 🧪 Testing

`createFakeProvider()` is deterministic: it answers from a script, or with the plainest value that fits the schema. It records every request in `calls`.

```ts
import { createFakeProvider, askForTools } from "@tropicalhub/kit-ai";

const provider = createFakeProvider();
provider.script(
  askForTools({ name: "check_stock", input: { sku: "saw" } }), // the model asks for a tool
  { reply: "Out of stock." }, // then answers
);
// provider.calls holds every request, in order
```

With `onText`, the fake streams its answer in pieces (`chunkCharacters`, `chunkDelayMs` to watch it in development), and `failMidStream('{"reply":"Hal')` scripts a call that breaks half way.

The abuse suite registers tests that prove your declaration's defenses: plain attacks cost nothing, a model that obeys an attack never reaches the caller, user text stays delimited, a failed call is friendly and not repeated, the same work never pays twice, and the ceiling holds under concurrency.

```ts
import { runAbuseSuite } from "@tropicalhub/kit-ai/testing";

runAbuseSuite({
  assistant: stockHelper,
  normalText: "Is the hammer in stock?",
  replyWith: (text) => ({ reply: text }),
  context: { principal: null },
  // ledger: () => yourPostgresLedger, // prove the ceiling on the real database
});
```

## 🤖 For AI agents

This package ships an agent skill (`tropicalhub-kit-ai`) that teaches Claude Code, Cursor, Codex and other coding agents how to use it correctly: the declarative model, a setup that compiles, the common patterns, the pitfalls and how to test. Install it into your agent with:

```bash
bunx @tropicalhub/skills install
```

The command copies the skills of every installed `@tropicalhub/*` package from `node_modules` into the skills folder of your agent. The package also ships `llms.txt`, `llms-full.txt` and an `AGENTS.md` with the full reference, generated from the code.

## 📄 License

MIT © Tropical Hub

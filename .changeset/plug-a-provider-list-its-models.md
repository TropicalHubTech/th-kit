---
"@tropicalhub/kit-ai": minor
"@tropicalhub/kit-workflow": patch
"@tropicalhub/kit-eval": patch
---

`@tropicalhub/kit-ai` brings a model catalog: declare a provider (driver, key, optional address) and list what its own API offers.

- `/catalog`: `createModelCatalog` for `anthropic`, `claude-subscription`, `openai`, `openrouter`, `gemini`, `groq`, `mistral`, `deepseek`, `xai`, `ollama` and any `openai-compatible` address; live lists that are remembered (`createPostgresModelListStore`, `sql/ai-models.sql`), `resolve` by family, `newerThan`, and a priced `provider()`.
- `/models` (browser-safe): readable names, families, `modelOptions` for a picker. `/icons` and `/icons/react`: provider and maker icons (from lobe-icons, MIT). `/prices`: the table of known prices with their sources.
- The gateway takes `maxTokensField` and `omitTemperature`. `AiProvider` may carry `pricing` and `isCovered`.

**Changes behaviour: a model with no price is now refused** instead of being charged a made-up fallback price. This applies to `createPricing`, `defaultPricing`, `answer`, `runToolLoop`, workflows and eval replays, and also to tests that use invented model ids (ids starting with `fake/` are still free).

Migrating:

- Give the price of each model you pay per use (`createPricing({ prices })`), or keep the old behaviour with `createPricing({ fallback: FALLBACK_PRICE })`. First-party list prices are already in the kit's table, which now replaces the fallback for them: recorded costs change.
- `AiErrorCode` and `AnswerFailure` gain `"price_unknown"`: a `switch` or `Record` over them that must be exhaustive needs the new case.
- A router, or a provider marked by `coveredProvider`, now brings its pricing: `answer` uses it when you pass none.

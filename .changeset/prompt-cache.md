---
"@tropicalhub/kit-ai": minor
---

The Anthropic provider caches the prompt of a tool loop, and the cost follows what the cache really charges.

- A request with tools, or with tool results, asks for the 5-minute prompt cache (a marker on the system prompt and the automatic one on the conversation). A single call without tools is sent as before.
- `CompletionResult` has `cacheReadTokens` and `cacheWriteTokens`, both inside `inputTokens`, which still means the whole prompt. `Pricing.costMicros` takes them as an optional fourth argument (`CachedTokens`); `runToolLoop`, `answer`, `resumeAnswer` and the router pass them. A caller with its own ledger that computes a cost from a result should pass the result there.
- `ModelPrice` and its `longContext` take the optional `cacheReadUsdMicrosPerMillionTokens` and `cacheWriteUsdMicrosPerMillionTokens`, and the table of known prices gives them for every Claude model. Without them a read costs as input and a write 1.25 times the input.
- Estimates, and so reservations, take the whole prompt at the cache write rate where it is dearer than the input: for Claude models the input part of a reservation is 25% higher than before. The same estimate is what a call that may have run, or reported no usage, is charged.

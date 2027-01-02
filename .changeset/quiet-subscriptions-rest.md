---
"@tropicalhub/kit-ai": minor
---

`@tropicalhub/kit-ai` knows when a subscription ran out and rests it until its hour.

- `createSubscriptionPool` (`/connections`): several subscriptions in order. `usable(model?)` gives the ones that can answer now, ready for a router. One that reached its limit or was refused leaves until its hour (8 days at most, `unknownRestMs` when none was said), a window ending in a family (`seven_day_opus`) rests only that family, and an overload rests nobody. `onRest` lets the app store it, with the writes of one entry in order and a failed one tried again; a changed `version` clears it. A window that paid extra usage goes on serving is not a limit. `coveredProvider` keeps `close`.
- `AiProviderError` gains `retryAt`, `limitWindow` and `isUsageLimit`. The Claude subscription provider fills them, the gateway and the Anthropic provider fill `retryAt` from the `Retry-After` of a 429, and `runToolLoop`, `answer` and the subagents hand them on.
- `createDeviceAuth`: `body: "form" | "json"`, `headers`, boolean `authorizationFields`, and `credentialFields` kept in `OAuthCredential.extra`, which `providerFor` of `createSubscriptionProvider` takes as a second argument.
- `/testing`: `fakeUsageLimit`.

**Changes behaviour:**

- A limit of a subscription that the program names only as a rejected `rate_limit_event` is `unavailable` when nothing was billed, as the other signs of it already were.
- A failed run of a subscription without tools now says its tokens in `AiProviderError.spent`, so the loop and the ledger count them, and a covered connection is charged nothing for it.
- A limit that arrives after tokens were billed, or after a tool ran, is `invalid_response`, so a router does not move on with the same question: read `AiProviderError.isUsageLimit`, not the code, to know a subscription ran out.
- `createDeviceAuth`: while polling, 408, 429 and 5xx are `pending` instead of an error (a 429 that says `slow_down` is `slow_down`), so the caller's `expiresAt` is what ends the polling; any other refusal of a poll throws `refused`; `refresh` only fails with `refused` or `unavailable` (a timeout and a page instead of JSON were `timeout` and `invalid_response`); a `verification_uri` that is not http or https is `invalid_response`.

---
"@tropicalhub/kit-hubspot": minor
---

What an app that ran its own HubSpot client needs to move onto the kit, with the same behavior.

- `missingScopesOf(body)` and `HubspotError.missingScopes`: the scopes a 403 lacks, from `context.missingScopes`, else `requiredGranularScopes`, else `requiredScopes`, of each error, without repeats. `details` is unchanged.
- Webhook signature v3: the twelve escapes of the query string decode in either case (`%3a` as `%3A`), `verifyWebhookSignature` takes `shouldAllowHttp` for whoever signs a loopback address in development, and refuses a signature that is not the base64 of a SHA-256. New `couldBeWebhookRequest({ timestamp, signature }, { now })` (headers' shape and age, no secret) and `computeWebhookSignature({ method, url, body, timestamp }, clientSecret)`.
- `rateWindowMs` option: the wait of a 429 without `Retry-After` or the interval header, on every path.
- `createRawHubspot(options).send(call)`: a call built elsewhere is sent with the client's token, timeout, `fetch`, `sleep` and 429 wait, and every HTTP status comes back as `{ status, contentType, text }`, a redirect included (never followed). A path off the base origin is `validation`; no answer is `unavailable` (GET) or `unknown_outcome`.
- `files.readSigned(url, { maxBytes, timeoutMs })` streams a signed URL as `AsyncIterable<Uint8Array>` and stops once the body passes `maxBytes`; `files.download` reads through it. `HubspotError.isTooLarge` marks a file over `maxBytes`. A wrapper or another implementation of `HelpDesk` has to add `files.readSigned`; the conformance suite covers it.

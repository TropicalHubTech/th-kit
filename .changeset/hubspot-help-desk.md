---
"@tropicalhub/kit-hubspot": minor
---

The help desk and what surrounds it: `conversations` (inboxes, channels, channel accounts, actors, threads, messages, original content, sending and internal comments), `pipelines`, `properties`, `owners`, `account` and `files` (search, signed URL, upload and a download bounded in size and in time, `maxBytes` and `timeoutMs` which must be numbers above zero, that follows redirects one hop at a time, only to HubSpot's own hosts, and fails with `unsupported` otherwise), plus `associations.batchList`, `associations.types` and `associations` on `get`. `HUBSPOT_OPERATIONS` marks every operation as a read or a write, with the ones that reach a customer or destroy something. The fake portal serves all of it, and two new suites check the help desk: one that only reads and one, for fake accounts, that writes and sends.

New options `shouldRetryReads` and `shouldCapRetryWait`, `HubspotError.tokenFailure()` for what the token function threw and `HubspotError.isEndlessListing` for a listing given up. A wrapper or another implementation of the `Hubspot` contract has to add the new operations.

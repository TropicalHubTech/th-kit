# @tropicalhub/kit-hubspot

## 0.2.3

### Patch Changes

- fd219d4: Migration table derived again from HubSpot's live specs. HubSpot no longer documents batch update and associations of `partner_clients` in v3, so `check` stops calling the batch update identical, and the status of an async folder update now has a date-based path.

## 0.2.2

### Patch Changes

- Published from GitHub Actions with npm provenance, so the origin of the package can be verified. No change in behaviour.

## 0.2.1

### Patch Changes

- 57c4bbd: `associations.batchList` now counts its limit of 1000 pages per record. Before, all the records of the call shared it, so a call with 1000 records that each had a second page failed with "the listing passed 1000 pages", although every one of them could be read.
- b64f2e4: `get(type, id, { associations })` now answers every associated id. Before, a record with more associations than HubSpot sends along with it came back with the first ones only and nothing said so. When there are more, `get` reads them from the associations listing: one more request per 500 ids of that type, none for the usual record.

## 0.2.0

### Minor Changes

- 98f0374: What an app that ran its own HubSpot client needs to move onto the kit, with the same behavior.

  - `missingScopesOf(body)` and `HubspotError.missingScopes`: the scopes a 403 lacks, from `context.missingScopes`, else `requiredGranularScopes`, else `requiredScopes`, of each error, without repeats. `details` is unchanged.
  - Webhook signature v3: the twelve escapes of the query string decode in either case (`%3a` as `%3A`), `verifyWebhookSignature` takes `shouldAllowHttp` for whoever signs a loopback address in development, and refuses a signature that is not the base64 of a SHA-256. New `couldBeWebhookRequest({ timestamp, signature }, { now })` (headers' shape and age, no secret) and `computeWebhookSignature({ method, url, body, timestamp }, clientSecret)`.
  - `rateWindowMs` option: the wait of a 429 without `Retry-After` or the interval header, on every path.
  - `createRawHubspot(options).send(call)`: a call built elsewhere is sent with the client's token, timeout, `fetch`, `sleep` and 429 wait, and every HTTP status comes back as `{ status, contentType, text }`, a redirect included (never followed). A path off the base origin is `validation`; no answer is `unavailable` (GET) or `unknown_outcome`.
  - `files.readSigned(url, { maxBytes, timeoutMs })` streams a signed URL as `AsyncIterable<Uint8Array>` and stops once the body passes `maxBytes`; `files.download` reads through it. `HubspotError.isTooLarge` marks a file over `maxBytes`. A wrapper or another implementation of `HelpDesk` has to add `files.readSigned`; the conformance suite covers it.

- b0b6048: The help desk and what surrounds it: `conversations` (inboxes, channels, channel accounts, actors, threads, messages, original content, sending and internal comments), `pipelines`, `properties`, `owners`, `account` and `files` (search, signed URL, upload and a download bounded in size and in time, `maxBytes` and `timeoutMs` which must be numbers above zero, that follows redirects one hop at a time, only to HubSpot's own hosts, and fails with `unsupported` otherwise), plus `associations.batchList`, `associations.types` and `associations` on `get`. `HUBSPOT_OPERATIONS` marks every operation as a read or a write, with the ones that reach a customer or destroy something. The fake portal serves all of it, and two new suites check the help desk: one that only reads and one, for fake accounts, that writes and sends.

  New options `shouldRetryReads` and `shouldCapRetryWait`, `HubspotError.tokenFailure()` for what the token function threw and `HubspotError.isEndlessListing` for a listing given up. A wrapper or another implementation of the `Hubspot` contract has to add the new operations.

### Patch Changes

- 229bdf2: A `Retry-After` of zero or less counts as absent: the client waits the window of the limit instead of trying again at once.

## 0.1.0

### Minor Changes

- 215e572: New package: a server-side HubSpot CRM client over the date-versioned REST API (`/crm/objects/2026-09`). One operation contract (get, batch get, search, create, update, upsert, archive, associations and a raw `request`), typed errors that carry no HubSpot message, retries that never repeat an unconfirmed write (`unknown_outcome`), webhook signature v3, an in-memory fake portal and a conformance suite. `request` refuses legacy paths with their end date and replacement, and `kit-hubspot check` lists them in a codebase with the verdict, replacement and reason of each call, and changes no file. No dependencies.

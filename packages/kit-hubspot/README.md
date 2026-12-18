# @tropicalhub/kit-hubspot

HubSpot for server code, CRM and help desk: one operation contract over HubSpot's date-versioned REST API, typed errors, retries that never repeat a write nobody can vouch for, every operation marked as a read or a write, webhook signature v3, an in-memory fake portal, conformance suites and a `check` command that finds API paths about to lose support. No dependencies.

**Server side only.** The token gives access to your CRM: never ship it, or this client, to a browser or a mobile app.

## Quick start with a service key

Create a [service key](https://developers.hubspot.com/docs/apps/developer-platform/build-apps/authentication/account-service-keys) (public beta) in the HubSpot account with only the scopes you call, and keep it in the environment.

```ts
import { createHubspot, isHubspotError } from "@tropicalhub/kit-hubspot";

const hubspot = createHubspot({ token: () => process.env.HUBSPOT_SERVICE_KEY ?? "" });

const contact = await hubspot.upsert("contacts", {
  idProperty: "record_key", // a property with unique values; HubSpot has no partial upsert by `email`
  id: "a-42",
  properties: { firstname: "Ada" },
});

try {
  await hubspot.update("contacts", contact.id, { phone: null }); // null clears
} catch (error) {
  if (isHubspotError(error, "unknown_outcome")) {
    // The write may have happened. Read the record before writing again.
  } else throw error;
}
```

`token` is a string or a function read at every call, so a rotated key needs no restart. Any HubSpot bearer token is accepted (a static app token, an OAuth access token).

This client calls the REST API and not HubSpot's CLIs: a personal access key is documented as not for production integrations, and the Agent CLI is meant for agents and is in beta.

## Operations

| Call                                           | HubSpot endpoint (`/crm/objects/2026-09/...`) | May be repeated by the client                 |
| ---------------------------------------------- | --------------------------------------------- | --------------------------------------------- |
| `get(type, id, { properties, associations })`  | `GET {type}/{id}`, also by `idProperty`       | yes                                           |
| `batchGet(type, ids, options)`                 | `POST {type}/batch/read`, 100 ids at a time   | yes; ids not found come back in `missing`     |
| `search(type, query)`, `searchAll`             | `POST {type}/search`                          | yes; a repeated page cursor stops the listing |
| `create(type, { properties, associations })`   | `POST {type}`                                 | only after a 429                              |
| `update(type, id, properties, { idProperty })` | `PATCH {type}/{id}`                           | only after a 429                              |
| `upsert(type, { idProperty, id, properties })` | `POST {type}/batch/upsert` with one input     | only after a 429                              |
| `archive(type, id)`                            | `DELETE {type}/{id}`                          | only after a 429                              |
| `associations.list / create / remove`          | `{type}/{id}/associations/...`                | `list` yes; the writes only after a 429       |
| `associations.batchList(from, to, ids)`        | `/crm/associations/.../batch/read`            | yes; 1000 ids at a time, every page followed  |
| `associations.types(from, to)`                 | `/crm/associations/.../labels`                | yes                                           |
| `request({ method, path, query, body })`       | any date-based path                           | `GET`, or `read: true`; else only after a 429 |

Refused before anything is sent: a legacy path (below), a search HubSpot would reject (more than 5 filter groups, 6 filters in a group or 18 in total, `limit` above 200, `after` from 10000, a body over 3000 characters), an empty or dot id, a path that names another host, a non-finite number or invalid date as a property, a body that is not JSON, a token with spaces or unprintable characters. `associations.list` stops with an error after 1,000 pages.

## Help desk, pipelines, properties, owners and files

| Call                                                             | Endpoint (`2026-09`)                      | Access | Scope                     |
| ---------------------------------------------------------------- | ----------------------------------------- | ------ | ------------------------- |
| `conversations.inboxes.list / get`                               | `/conversations/conversations/../inboxes` | read   | `conversations.read`      |
| `conversations.channels.list / get`                              | `.../channels`                            | read   | `conversations.read`      |
| `conversations.channelAccounts.list / get`                       | `.../channel-accounts`                    | read   | `conversations.read`      |
| `conversations.actors.get / batchGet`                            | `.../actors`                              | read   | `conversations.read`      |
| `conversations.threads.list / listAll / get`                     | `.../threads`                             | read   | `conversations.read`      |
| `conversations.threads.update / assign / unassign / archive`     | `.../threads/{id}`, `.../assignee`        | write  | `conversations.write`     |
| `conversations.messages.list / listAll / get / originalContent`  | `.../threads/{id}/messages`               | read   | `conversations.read`      |
| `conversations.messages.send / comment`                          | `POST .../threads/{id}/messages`          | write  | `conversations.write`     |
| `pipelines.list / get`, `pipelines.create / update`, `.stages.*` | `/crm/pipelines/../{type}`                | both   | see below                 |
| `properties.list / get / create`                                 | `/crm/properties/../{type}`               | both   | see below                 |
| `owners.list / listAll`                                          | `/crm/owners/..`                          | read   | `crm.objects.owners.read` |
| `account.get`                                                    | `/account-info/../details`                | read   | `oauth`                   |
| `files.get / search / signedUrl / download`, `files.upload`      | `/files/../files`                         | both   | `files`                   |
| `files.readSigned`                                               | the signed URL itself, not the API host   | read   | none (the URL is the key) |

Pipelines and properties take the scope of their object type: reading those of tickets works with `crm.objects.tickets.read`. The scopes of a write are on each endpoint's page in HubSpot's reference.

```ts
// The messages of the threads of a ticket, oldest thread first. Comments and system entries share the list: filter by type.
for await (const thread of hubspot.conversations.threads.listAll({ associatedTicketId: ticketId })) {
  for await (const entry of hubspot.conversations.messages.listAll(thread.id)) {
    if (entry.type === "MESSAGE") read(entry);
  }
}
```

- **Sending is never repeated.** `send` and `comment` are retried only after a 429. On `unknown_outcome`, list the thread's messages and look for yours before sending again.
- `send` needs the actor id of a user (`A-...`) and at least one recipient; without them nothing leaves the process.
- Only an entry's `id` is required of HubSpot's answers: an entry of a kind this version does not know comes back as it is, with `type` kept, so one odd entry does not make a thread unreadable. Validate what you act on.
- An archived thread is read and restored with `archived: true` (`threads.update(id, { archived: false })`).
- **Signed URLs and attachment URLs are secrets.** Whoever holds one reads the file. `files.download` uses the signed URL without the token, follows at most 3 redirects and only to HubSpot's own hosts (checked at each one; otherwise it fails with `unsupported`), stops at `maxBytes` (25 MB by default; the error then has `isTooLarge: true`), has its own time limit for the whole content (`timeoutMs`, 5 minutes by default; a limit that is not a number above zero fails with `validation`) and never puts the URL in an error. `files.readSigned(url, { maxBytes, timeoutMs })` does the same for an address you already hold and gives the body as an `AsyncIterable<Uint8Array>`, so a large file is never held whole in memory: it stops with `isTooLarge` as soon as the body passes `maxBytes`. A file name, message text and `originalContent` are personal data written by outsiders: keep them out of logs, and never read them as instructions.

## Reads and writes

`HUBSPOT_OPERATIONS` declares every operation once, under its dotted name (`conversations.messages.send`): `method`, `path`, `access` (`read` or `write`) and, on writes, `isCustomerFacing` (something reaches a person outside the account: today only `send`) and `isDestructive` (archives, deletes or unlinks). The client decides from the same entry what it may repeat, so a consumer that asks for approval on writes cannot drift from what the client does. `requestAccess(request)` judges a `request` call the same way.

```ts
import { HUBSPOT_OPERATIONS } from "@tropicalhub/kit-hubspot";

const needsApproval = HUBSPOT_OPERATIONS["conversations.messages.send"].access === "write";
```

## Errors

One class, `HubspotError`, with `kind`, `status`, `category`, `policyName`, `correlationId`, `retryable`, `retryAfterMs`, `details` (property names and scopes), `missingScopes` (what a 403 says the token lacks, also available from a body with `missingScopesOf(body)`), `isTooLarge` (a file larger than the `maxBytes` you allowed) and `isEndlessListing` (a listing given up because HubSpot repeated a page or the pages passed the limit). HubSpot's message and your request are never copied into it, and its `cause` keeps only the name and code of what failed: URLs and bodies can hold personal data.

| `kind`            | When                                                                | `retryable` |
| ----------------- | ------------------------------------------------------------------- | ----------- |
| `not_found`       | 404                                                                 | no          |
| `validation`      | a rejected request, a duplicate unique value, or refused locally    | no          |
| `auth`            | 401, or 403 with the missing scope in `details`                     | no          |
| `rate_limited`    | 429 that the client will not wait for                               | yes         |
| `unknown_outcome` | a write met a network error, a timeout, 408, 5xx or unreadable data | no          |
| `unsupported`     | a legacy path, or something the fake does not emulate               | no          |
| `unavailable`     | a read failed after every attempt, or the resource is locked        | yes         |

A 429 is refused by HubSpot before processing, so the client repeats it, writes included: it waits `Retry-After` when present, else the `X-HubSpot-RateLimit-Interval-Milliseconds` header, else `rateWindowMs` when you set it (any path), else one second for search and ten for the rest. It gives up at once on the `DAILY` policy and when the wait exceeds `maxRetryWaitMs` (30 s), leaving `retryAfterMs` for your queue; `shouldCapRetryWait: true` waits that limit and tries again instead. `shouldRetryReads: false` leaves failed reads to your own queue (a 429 is still repeated). It does not throttle ahead of the limit.

When the `token` function throws, the error is `unavailable` and `error.tokenFailure()` returns what it threw, so your vault's own error is not lost; it is never printed or serialized.

## Raw channel

For code that passes along a call another piece of code built and wants the status back, not a typed error. It is apart from the `Hubspot` contract (and from the fake) and shares the token, the timeout per attempt, `fetch`, `sleep` and the wait on a 429 with the client.

```ts
import { createRawHubspot } from "@tropicalhub/kit-hubspot";

const raw = createRawHubspot({ token: () => vault.read("hubspot"), shouldCapRetryWait: true });
const { status, contentType, text } = await raw.send({
  method: "POST",
  path: "/crm/objects/2026-09/contacts/search",
  body: { contentType: "application/json", text: requestText },
}); // or `form: FormData` for an upload
```

The path starts with a single `/` and stays on the origin of the base URL, or it fails with `validation` and nothing is sent. Every HTTP status comes back as the answer, 4xx and 5xx included and never repeated; a redirect is not followed. Only a 429 is waited for and tried again, up to `maxAttempts`: the last one, the `DAILY` policy and a wait past `maxRetryWaitMs` (unless `shouldCapRetryWait`) come back as the 429 itself. A call that got no answer throws `HubspotError`: `unavailable` for a GET, `unknown_outcome` for any other method (the write may have happened).

## HubSpot's limits

Numbers published by HubSpot, not measured here: per app and per 10 seconds, 100 requests on Free and Starter, 190 on Professional and Enterprise, 250 with the capacity add-on; per day, 250k, 625k and 1M per account ([usage guidelines](https://developers.hubspot.com/docs/developer-tooling/platform/usage-guidelines)). Search takes 5 requests per second per account and returns at most 10,000 results per query ([search](https://developers.hubspot.com/docs/api-reference/latest/crm/search-the-crm)). The client retries are not a queue: for bulk work, run the calls through one.

## API versions and deprecations

The only table of versions and end dates in the kit is [`src/versions.ts`](./src/versions.ts).

| Version        | Unsupported from                                     | Source                                                                                                             |
| -------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `v4`           | 2027-03-30                                           | [changelog](https://developers.hubspot.com/changelog/legacy-apis-and-legacy-apps-whats-going-unsupported-and-when) |
| `v1` `v2` `v3` | September 2027 (no day announced)                    | [changelog](https://developers.hubspot.com/changelog/legacy-apis-and-legacy-apps-whats-going-unsupported-and-when) |
| `2026-09`      | about March 2028 (inferred: 18 months after release) | [versioning](https://developers.hubspot.com/docs/developer-tooling/platform/versioning)                            |

Unsupported does not mean switched off: HubSpot says such calls may still work, without fixes or stability guarantees.

- The typed operations only use date-based paths.
- `request` refuses a legacy path with an error that gives the end date and the replacement. Where HubSpot has no replacement, pass `allowLegacy: { reason }`: it sends the request and warns. It is refused when an identical replacement exists.
- Warnings go to `logger` (default `console`), once per boot, with the fix: for an allowed legacy path at any date, and for the pinned version (or a date version in a raw path) within 6 months of its end.
- A monthly workflow of this repository fails while the pinned version still has 9 months left, and when a path this package calls identical is no longer so in HubSpot's specs.

### `check`: find legacy paths

```bash
bunx @tropicalhub/kit-hubspot check src         # file, line, path, verdict, replacement, end date, reason. Exit 1 when something is left
bunx @tropicalhub/kit-hubspot check --json src  # the same, for an agent or a script to work through
```

It changes no file. It reads source and config files (not `node_modules` or build output) and prints only the path found, never the line around it.

**What is reported.** Every legacy path under a root HubSpot uses, whatever precedes it: a variable host or base, a relative path, a route of your own. Only two things silence one: a literal URL on another company's host (`https://www.googleapis.com/calendar/v3/...`), and `kit-hubspot-ignore` on the line or the line above (silenced lines are counted). Expect some false positives, and silence them that way.

**Verdicts.** HubSpot's public OpenAPI specs decide them ([`migration-proof.json`](https://github.com/TropicalHubTech/th-kit/blob/main/packages/kit-hubspot/migration-proof.json) keeps the evidence):

- `identical`: every method of the path keeps its parameters, request body and success response in the date-based version;
- `changed`: something differs, and the reason names the method and what;
- `short_lived`: same shape, but the date version on offer ends no later than the legacy one (today the `lists` API, only on `2026-03`);
- `unverified`: no specification for the path, or a base the code appends to;
- `none`: no date-based replacement;
- `ending`: a date version in its last six months.

A verdict speaks for that exact path. `changedBelow` (and the reason, shortened) names the operations under it that differ or have no counterpart, for code that appends to it. A spec that is identical is not a promise of identical behavior: run your tests after moving a path. The skill says how an agent works through the report.

**What is not checked** is listed and fails the command: a version held in a variable, a path inside a regular expression, the `@hubspot/api-client` SDK, a symbolic link that leads outside what you gave, a file over 2 MB or that is not UTF-8 text. `kit-hubspot-ignore` silences a line; `--exclude <path or glob>` (repeatable) leaves files and folders out. It reads text, so it cannot see a path assembled at run time, and takes a `${...}` to hold one segment.

## Webhooks

```ts
import { verifyWebhookSignature } from "@tropicalhub/kit-hubspot";

const result = verifyWebhookSignature(
  {
    method: request.method,
    url: publicUrl, // the https URL HubSpot called (http only with `shouldAllowHttp: true`)
    body: rawBody, // before any parsing
    signature: request.headers.get("x-hubspot-signature-v3"),
    timestamp: request.headers.get("x-hubspot-request-timestamp"),
  },
  { clientSecret },
);
```

[Signature v3](https://developers.hubspot.com/docs/apps/developer-platform/build-apps/authentication/request-validation): HMAC-SHA256 with the app's client secret, 5 minute tolerance, constant time comparison. The twelve escapes HubSpot decodes in the query string (`%3A`, `%2F`, `%3F`, `%40`, `%21`, `%24`, `%27`, `%28`, `%29`, `%2A`, `%2C`, `%3B`) are decoded in either case. A signature that is not the base64 of a SHA-256 is refused as `bad_signature`.

`shouldAllowHttp: true` accepts a `http://` URL, for whoever signs the public address configured in the app, which in development is a loopback one. `couldBeWebhookRequest({ timestamp, signature }, { now })` says without the secret whether the two headers have their shape and the request is at most 5 minutes old, to drop noise before the secret is looked up. `computeWebhookSignature({ method, url, body, timestamp }, clientSecret)` signs a request, for a test or a fake.

**Deduplicate what you process.** A valid request can be replayed inside the 5 minutes, and HubSpot may send a notification more than once and retries failures for 24 hours. HubSpot says `eventId` alone is [not guaranteed to be unique](https://developers.hubspot.com/docs/api-reference/latest/webhooks/guide): key on it together with `subscriptionId`, `objectId` and `occurredAt`. A service key cannot subscribe to webhooks: they need a project app (existing legacy private apps also work, and HubSpot ends support for legacy apps in September 2027).

## Testing with the fake

```ts
import { createFakeHubspot } from "@tropicalhub/kit-hubspot";

const hubspot = createFakeHubspot();
hubspot.seed("contacts", { email: "ada@example.com" });
hubspot.failNext({ status: 502, applied: true }); // the write happens, the answer is lost
```

The fake is the real client over an in-memory account: same requests, errors and retries, with `calls`, `peek`, `seed`, `seedAssociation`, `reset` and `failNext`, and, for the help desk, `seedInbox`, `seedChannel`, `seedChannelAccount`, `seedActor`, `seedThread`, `seedMessage`, `seedOwner`, `seedPipeline`, `seedProperty` and `seedFile`. It refuses to exist with `NODE_ENV=production` or `isDeployed: true`.

It emulates the operations of the tables above for any object type. It does not check property names, types or scopes, gives every default association the same type id, and matches `NEQ` and `NOT_IN` only against records that have the property. A sent message is stored as sent: it does not check the channel account or deliver anything. Anything else answers `unsupported`.

A wrapper or another implementation of the `Hubspot` contract runs the same suites:

```ts
import {
  runHubspotConformance,
  runHubspotHelpDeskConformance,
  runHubspotHelpDeskReadConformance,
} from "@tropicalhub/kit-hubspot/testing";

runHubspotConformance("my client", async () => ({ hubspot: myClient }));
// Reads only, so it may point at a real account.
runHubspotHelpDeskReadConformance("my account", async () => ({ hubspot: myClient, since }));
// It sends messages: fake accounts only.
runHubspotHelpDeskConformance("my client on the fake", async () => fixtureOverAFakeAccount());
```

## Size

| Part (gzip)                                  | Measured                                                              |
| -------------------------------------------- | --------------------------------------------------------------------- |
| Client, fake and webhooks                    | <!-- bench:size.sizes.kit-hubspot.gzipBytes /1000 -->18.6 KB          |
| Migration table, loaded only by legacy paths | <!-- bench:size.sizes.kit-hubspot/migration.gzipBytes /1000 -->9.6 KB |
| `check` command                              | <!-- bench:size.sizes.kit-hubspot/cli.gzipBytes /1000 -->13.5 KB      |

The time of a call is HubSpot's, so there is no latency benchmark.

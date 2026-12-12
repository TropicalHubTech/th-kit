# @tropicalhub/kit-hubspot

The HubSpot CRM for server code: one operation contract over HubSpot's date-versioned REST API, typed errors, retries that never repeat a write nobody can vouch for, webhook signature v3, an in-memory fake portal, a conformance suite and a `check` command that finds API paths about to lose support. No dependencies.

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
| `get(type, id, { properties, idProperty })`    | `GET {type}/{id}`                             | yes                                           |
| `batchGet(type, ids, options)`                 | `POST {type}/batch/read`, 100 ids at a time   | yes; ids not found come back in `missing`     |
| `search(type, query)`, `searchAll`             | `POST {type}/search`                          | yes; a repeated page cursor stops the listing |
| `create(type, { properties, associations })`   | `POST {type}`                                 | only after a 429                              |
| `update(type, id, properties, { idProperty })` | `PATCH {type}/{id}`                           | only after a 429                              |
| `upsert(type, { idProperty, id, properties })` | `POST {type}/batch/upsert` with one input     | only after a 429                              |
| `archive(type, id)`                            | `DELETE {type}/{id}`                          | only after a 429                              |
| `associations.list / create / remove`          | `{type}/{id}/associations/...`                | `list` yes; the writes only after a 429       |
| `request({ method, path, query, body })`       | any date-based path                           | `GET`, or `read: true`; else only after a 429 |

Refused before anything is sent: a legacy path (below), a search HubSpot would reject (more than 5 filter groups, 6 filters in a group or 18 in total, `limit` above 200, `after` from 10000, a body over 3000 characters), an empty or dot id, a path that names another host, a non-finite number or invalid date as a property.

## Errors

One class, `HubspotError`, with `kind`, `status`, `category`, `policyName`, `correlationId`, `retryable`, `retryAfterMs` and `details` (property names and missing scopes). HubSpot's message and your request are never copied into it: both can hold personal data.

| `kind`            | When                                                                | `retryable` |
| ----------------- | ------------------------------------------------------------------- | ----------- |
| `not_found`       | 404                                                                 | no          |
| `validation`      | a rejected request, a duplicate unique value, or refused locally    | no          |
| `auth`            | 401, or 403 with the missing scope in `details`                     | no          |
| `rate_limited`    | 429 that the client will not wait for                               | yes         |
| `unknown_outcome` | a write met a network error, a timeout, 408, 5xx or unreadable data | no          |
| `unsupported`     | a legacy path, or something the fake does not emulate               | no          |
| `unavailable`     | a read failed after every attempt, or the resource is locked        | yes         |

A 429 is refused by HubSpot before processing, so the client repeats it, writes included: it waits `Retry-After` when present, else the `X-HubSpot-RateLimit-Interval-Milliseconds` header, else one second for search and ten for the rest. It gives up at once on the `DAILY` policy and when the wait exceeds `maxRetryWaitMs` (30 s), leaving `retryAfterMs` for your queue. It does not throttle ahead of the limit.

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
- A monthly workflow of this repository fails while the pinned version still has 9 months left, and when a path this package would rewrite is no longer identical in HubSpot's specs.

### `check`: find and fix legacy paths

```bash
bunx @tropicalhub/kit-hubspot check src        # list: file, line, end date, replacement. Exit 1 when something is left
bunx @tropicalhub/kit-hubspot check --fix src  # rewrite the proven ones, list the rest
bunx @tropicalhub/kit-hubspot check --json src
```

It reads source and config files (not `node_modules` or build output) and prints only the path found, never the line around it. `--fix` rewrites a path only when **every** HTTP method it can reach has the same parameters, request body and success response in the date-based version, following HubSpot's public OpenAPI specs ([`migration-proof.json`](https://github.com/TropicalHubTech/th-kit/blob/main/packages/kit-hubspot/migration-proof.json) keeps the evidence per path). A base that the code appends to (an exported constant, a trailing slash, a concatenation, a constant or property extended in the file) is never rewritten, because what gets appended cannot be proven. A path is also left when the date version on offer ends no later than the legacy one (today the `lists` API, only on `2026-03`). All the rest is listed for you: changed shapes, bases, paths without a replacement, and paths that have no specification (v1 and v2 among them).

It reads text. A `${...}` is taken to hold one segment, and a base that a function returns or that another file extends without an export is not recognized. It cannot see a path assembled at run time. It says so where it can tell (a version held in a variable, a path inside a regular expression, the `@hubspot/api-client` SDK). A spec that is identical is not a promise of identical behavior: run your tests after `--fix`.

## Webhooks

```ts
import { verifyWebhookSignature } from "@tropicalhub/kit-hubspot";

const result = verifyWebhookSignature(
  {
    method: request.method,
    url: publicUrl, // the https URL HubSpot called
    body: rawBody, // before any parsing
    signature: request.headers.get("x-hubspot-signature-v3"),
    timestamp: request.headers.get("x-hubspot-request-timestamp"),
  },
  { clientSecret },
);
```

[Signature v3](https://developers.hubspot.com/docs/apps/developer-platform/build-apps/authentication/request-validation): HMAC-SHA256 with the app's client secret, 5 minute tolerance, constant time comparison. A service key cannot subscribe to webhooks: they need a project app (existing legacy private apps also work, and HubSpot ends support for legacy apps in September 2027).

## Testing with the fake

```ts
import { createFakeHubspot } from "@tropicalhub/kit-hubspot";

const hubspot = createFakeHubspot();
hubspot.seed("contacts", { email: "ada@example.com" });
hubspot.failNext({ status: 502, applied: true }); // the write happens, the answer is lost
```

The fake is the real client over an in-memory account: same requests, errors and retries, with `calls`, `peek`, `seed`, `reset` and `failNext`. It refuses to exist with `NODE_ENV=production` or `isDeployed: true`.

It emulates the operations of the table above for any object type. It does not check property names, types or scopes, gives every default association the same type id, and matches `NEQ` and `NOT_IN` only against records that have the property. Anything else answers `unsupported`.

A wrapper or another implementation of the `Hubspot` contract runs the same suite:

```ts
import { runHubspotConformance } from "@tropicalhub/kit-hubspot/testing";

runHubspotConformance("my client", async () => ({ hubspot: myClient }));
```

## Size

| Part (gzip)                                  | Measured                                                              |
| -------------------------------------------- | --------------------------------------------------------------------- |
| Client, fake and webhooks                    | <!-- bench:size.sizes.kit-hubspot.gzipBytes /1000 -->9.6 KB           |
| Migration table, loaded only by legacy paths | <!-- bench:size.sizes.kit-hubspot/migration.gzipBytes /1000 -->9.2 KB |
| `check` command                              | <!-- bench:size.sizes.kit-hubspot/cli.gzipBytes /1000 -->12.8 KB      |

The time of a call is HubSpot's, so there is no latency benchmark.

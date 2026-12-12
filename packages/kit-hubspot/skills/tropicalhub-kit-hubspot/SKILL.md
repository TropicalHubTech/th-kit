---
name: tropicalhub-kit-hubspot
description: Guides correct use of @tropicalhub/kit-hubspot, the server-side HubSpot CRM client for Bun and Node (createHubspot, createFakeHubspot, verifyWebhookSignature, runHubspotConformance, the kit-hubspot check command). Use when the user reads or writes HubSpot records (contacts, companies, deals, tickets, custom objects), searches the CRM, creates associations, upserts, handles HubSpot rate limits or errors, verifies HubSpot webhooks, tests HubSpot code without a portal, migrates legacy crm/v3 or crm/v4 API paths to date-based versions, or when code imports @tropicalhub/kit-hubspot.
---

# @tropicalhub/kit-hubspot

Use this skill whenever server code talks to HubSpot through `@tropicalhub/kit-hubspot`.

## Mental model

- `createHubspot({ token })` is the whole setup. The token is a service key; pass a function so rotation needs no restart. One client per process.
- The typed operations call date-based paths only. `request` covers every other endpoint with the same auth, retries and errors.
- A read is retried on network and server failures. A write is retried only after a 429, because HubSpot refuses a 429 before processing it.
- Errors carry no HubSpot message and no request data. Use `kind`, `details` and `correlationId`.

## Patterns

```ts
// Idempotent write: a unique property and upsert, never "search then create".
await hubspot.upsert("deals", { idProperty: "record_key", id: key, properties });

// A write with no verdict: settle it through a unique property, never through search, which lags behind writes.
const deal = { record_key: key, dealname: name };
try {
  await hubspot.create("deals", { properties: deal });
} catch (error) {
  if (!isHubspotError(error, "unknown_outcome")) throw error;
  // Updates the record when the create happened, creates it when it did not.
  await hubspot.upsert("deals", { idProperty: "record_key", id: key, properties: deal });
}

// Many ids: one call, not a loop of get.
const { records, missing } = await hubspot.batchGet("contacts", ids, { properties: ["email"] });
```

## Pitfalls

- Search is eventually consistent and limited to 5 requests per second and 10,000 results: do not use it to check a write you just made; use `get` with `idProperty`.
- HubSpot wants lowercase values in `IN` and `NOT_IN` for string properties.
- Partial upsert does not work with `idProperty: "email"`: use a custom unique property.
- `create` with a repeated unique value is `validation`, not an update.
- Property values come back as strings, or null when requested and unset.

## Tests

Use `createFakeHubspot()` and pass it where a `Hubspot` is expected. Script failures with `failNext`; `applied: true` performs the write and then fails, which is how `unknown_outcome` is tested.

## Legacy API paths

Read `references/api-versions.md` before writing a raw path or migrating old code.

### Fixing from the report

`bunx @tropicalhub/kit-hubspot check --json <dir>` gives `file`, `line`, `path`, `verdict`, `replacement`, `end`, `reason` and `changedBelow` for each call. It edits nothing.

- `identical`: read the call site first (wrapper, base URL, base path), edit the path where it is written, then run the project's tests. Mocks that match the old path fail, and that is expected.
- `changed`: follow the difference named in `reason`, compare the two references in HubSpot's documentation, and change code and tests together. Never rename the path alone.
- `unverified`, `short_lived`, `none`, `ending`: act on `reason`; do not rename on a guess.
- Never edit a base path without checking each use of it: every path built from it needs its own verdict. `changedBelow` lists the operations under the path that differ or have no counterpart, whatever the verdict of the path itself.

## Webhooks

`verifyWebhookSignature({ method, url, body, signature, timestamp }, { clientSecret })` with the raw body and the public https URL. Webhooks need a project app: a service key cannot subscribe.

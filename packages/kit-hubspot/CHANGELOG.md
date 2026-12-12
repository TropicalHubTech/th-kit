# @tropicalhub/kit-hubspot

## 0.1.0

### Minor Changes

- 215e572: New package: a server-side HubSpot CRM client over the date-versioned REST API (`/crm/objects/2026-09`). One operation contract (get, batch get, search, create, update, upsert, archive, associations and a raw `request`), typed errors that carry no HubSpot message, retries that never repeat an unconfirmed write (`unknown_outcome`), webhook signature v3, an in-memory fake portal and a conformance suite. `request` refuses legacy paths with their end date and replacement, and `kit-hubspot check` lists them in a codebase with the verdict, replacement and reason of each call, and changes no file. No dependencies.

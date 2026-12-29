# Stores and files

`readAcceptancePackageFile(ticket, directory)` reads `<directory>/<ticket>.json` and returns `null` for a missing file or an invalid slug. `listAcceptancePackageFiles(directory)` returns active packages sorted by ticket, skipping `_` and `.` files and `archived: true`. Both throw `AcceptancePackageError` naming the file on a malformed package or a ticket mismatch.

`AcceptanceDecisionStore` has two methods: `latest({ ticket, recordId })` and `record({ ticket, recordId, decision, reviewer, comment, version?, commit? })`. `createMemoryAcceptanceStore({ now })` is the in-memory fake with an injectable clock.

`createHubspotAcceptanceStore(hubspot, { labels, associationTypeId, now })` uses a `Hubspot` client from `@tropicalhub/kit-hubspot`: `record` creates a note on the ticket with `hs_note_body` and `hs_timestamp` associated through `HUBSPOT_DEFINED` type `228`; `latest` lists the ticket's notes, reads their bodies in batches and returns the newest answer written by this package marker.

`runAcceptanceStoreConformance(name, setup)` runs the shared rules against a store factory receiving `{ now }`: empty, record and read, latest wins, isolation by package and record. Use `createFakeHubspot()` for a HubSpot store test without network; it refuses to exist in a published environment.

# Stores and files

`readAcceptancePackageFile(slug, directory)` reads `<directory>/<slug>.json` and returns `null` for a missing file or an invalid slug. `listAcceptancePackageFiles(directory)` returns active packages sorted by slug, skipping `_` and `.` files and `archived: true`. Both throw `AcceptancePackageError` naming the file on a malformed package or a slug mismatch.

`AcceptanceDecisionStore` has two methods: `latest({ slug, recordId, objectType? })` and `record({ slug, recordId, objectType?, decision, reviewer, comment, version?, commit? })`. `createMemoryAcceptanceStore({ now })` is the in-memory fake with an injectable clock.

`createHubspotAcceptanceStore(hubspot, { labels, objectType, associationTypeIds, now })` uses a `Hubspot` client from `@tropicalhub/kit-hubspot`: `record` creates a note with `hs_note_body` and `hs_timestamp` associated with the target record through `HUBSPOT_DEFINED`; `latest` lists the record's notes, reads their bodies in batches and returns the newest answer written by this package marker. The defaults are `tickets` (`228`), `deals` (`214`), `contacts` (`202`) and `companies` (`190`); a custom object type needs its own id in `associationTypeIds`, and a target without `objectType` uses the store's `objectType` option (default `tickets`).

`runAcceptanceStoreConformance(name, setup)` runs the shared rules against a store factory receiving `{ now }`: empty, record and read, latest wins, isolation by package and record. Use `createFakeHubspot()` for a HubSpot store test without network; it refuses to exist in a published environment.

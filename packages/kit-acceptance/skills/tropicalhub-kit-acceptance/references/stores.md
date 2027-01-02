# Stores and files

`readAcceptancePackageFile(slug, directory)` reads `<directory>/<slug>.json` and returns `null` for a missing file or an invalid slug. `listAcceptancePackageFiles(directory)` returns active packages sorted by slug, skipping `_` and `.` files and `archived: true`. Both throw `AcceptancePackageError` naming the file on a malformed package or a slug mismatch.

`AcceptanceDecisionStore` has two methods: `latest({ slug, recordId, objectType? })` and `record({ slug, recordId, objectType?, decision, reviewer, comment, version?, commit? })`. `createMemoryAcceptanceStore({ now })` is the in-memory fake with an injectable clock.

`createHubspotAcceptanceStore(hubspot, { labels, objectType, associationTypeIds, now })` uses a `Hubspot` client from `@tropicalhub/kit-hubspot`: `record` creates a note with `hs_note_body` and `hs_timestamp` associated with the target record through `HUBSPOT_DEFINED`; `latest` lists the record's notes, reads their bodies in batches and returns the newest answer written by this package marker. The defaults are `tickets` (`228`), `deals` (`214`), `contacts` (`202`) and `companies` (`190`); a custom object type needs its own id in `associationTypeIds`, and a target without `objectType` uses the store's `objectType` option (default `tickets`).

`AcceptanceHistoryStore` adds `history(target)`: every answer of the package on the record, oldest first, replaced versions included (memory, Postgres, HubSpot). `AcceptanceVersionedStore` adds `publish(target, { version, commit? })` and `review(target)` (memory, Postgres), where `review` is `{ status: "pending" | "approved" | "changes_requested", published, answer, answers }`.

`createPostgresAcceptanceStore(sql, { now? })` from `/postgres` takes a Bun `SQL` and uses the tables of `sql/acceptance.sql` (idempotent; run it in your migrations). It locks the row of the delivery for each write, so several processes agree, and takes `recordedAt` from the database unless `now` is given. It never updates or deletes an answer. Built on a transaction of the application (`sql.begin`, READ COMMITTED) it writes inside it, so an answer and the records the application moves with it are kept or lost together.

Rules of a published delivery, the same on memory and Postgres:

- `latest` and `review` count only answers to the published version. Another version or commit, a rollback included, drops the earlier approval; the same pair published again changes nothing.
- `record` needs the published `version` (and `commit`, when one was published), else `version_changed`.
- A request for changes on the published version is always recorded. An approval over one needs `seenAnswers` (`review().answers` of the screen) covering it, else `changes_requested_unseen`. So an approval and a request given at once end as `changes_requested`.
- A refusal throws `AcceptanceConflictError` with `code` and the current `review`, and records nothing.
- Before the first publication `review` is `pending` and `latest` returns the newest answer; those answers do not count once a version is published.

The suites of `/testing` take a store factory receiving `{ now }` and an optional `skip`: `runAcceptanceStoreConformance` (empty, record and read, latest wins, isolation), `runAcceptanceHistoryConformance` (the former plus history) and `runAcceptanceVersionedConformance` (the former plus versions and races). Use `createFakeHubspot()` for a HubSpot store test without network; it refuses to exist in a published environment.

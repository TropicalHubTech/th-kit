---
"@tropicalhub/kit-acceptance": minor
---

Added a Postgres store (`/postgres`, tables in `sql/acceptance.sql`), the history of answers (`history`, on the memory, Postgres and HubSpot stores) and approvals tied to a version (`publish` and `review`, on memory and Postgres): a new version stops an earlier approval from holding without erasing it, and a published delivery refuses with `AcceptanceConflictError` an answer for a replaced version or an approval over a request for changes the reviewer did not see. Added `/testing` suites for both levels, and `createAcceptancePass`/`verifyAcceptancePass` in `/access` so a reviewer already signed in to an application opens a preview without the access code. Existing stores and the HubSpot store keep working; `latest` only changes on a delivery that had a version published. The Postgres store also writes inside a transaction of the application when built on one.

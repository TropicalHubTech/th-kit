# @tropicalhub/kit-acceptance

## 0.4.0

### Minor Changes

- d699a19: Added a Postgres store (`/postgres`, tables in `sql/acceptance.sql`), the history of answers (`history`, on the memory, Postgres and HubSpot stores) and approvals tied to a version (`publish` and `review`, on memory and Postgres): a new version stops an earlier approval from holding without erasing it, and a published delivery refuses with `AcceptanceConflictError` an answer for a replaced version or an approval over a request for changes the reviewer did not see. Added `/testing` suites for both levels, and `createAcceptancePass`/`verifyAcceptancePass` in `/access` so a reviewer already signed in to an application opens a preview without the access code. Existing stores and the HubSpot store keep working; `latest` only changes on a delivery that had a version published. The Postgres store also writes inside a transaction of the application when built on one.

### Patch Changes

- Updated dependencies [fd219d4]
  - @tropicalhub/kit-hubspot@0.2.3

## 0.3.0

### Minor Changes

- e47f690: `validateAcceptanceDecisionInput` accepts an optional `reviewers` list from the package and returns `reviewer_not_allowed` for a name outside it. The package `reviewers` list is now the closed choice the page renders, instead of a free-text reviewer field.

## 0.2.0

### Minor Changes

- 0e0a82e: Added `@tropicalhub/kit-acceptance`: declarative acceptance packages for client review from any demand origin (ticket, email, call, Slack, task or other source), with a framework-free parser and decision check, dynamic sections (text, list, table, metrics, code, diff, media and application-defined custom blocks), configurable plain-text decision notes, an in-memory decision store, a directory loader, a HubSpot record store for tickets, deals, contacts, companies and custom objects, an access module (`/access`) with a stable code per preview scope, hash verification and signed sessions, and a store conformance suite. The package also carries the reviewer-first rule: the reviewer only judges, so every step records a check already performed (`status`, `observed`), links carry a `description` of the prepared scenario, and changed values are shown as numbers.

# @tropicalhub/kit-acceptance

Declarative acceptance packages for client review: one declaration per delivery or demand with its origin, prepared checks, prepared links, a before-and-after comparison, evidence and a recorded accepted-or-changes answer. Core has no framework and no dependency; the application declares its packages, theme, labels and decision store.

## How to declare

1. Prepare the scenario and run the flow yourself in the test environment. Protect the preview with one access code per preview scope using `@tropicalhub/kit-acceptance/access`: derive it from a server secret and the scope, post it in the pull request for the team to send, gate the page and the decision API, and set a signed `httpOnly` cookie after the reviewer types it; fail closed in a deployed preview when the secret or hash is missing and never put the code in a URL. Then write `acceptance/<slug>.json` with `slug`, `title`, `summary`, `origin: { kind, reference, url? }`, `approvalTarget: { recordId, objectType?, url? }`, `steps` and `links`. The reviewer only looks and decides; never ask them to create or edit a record, add items or reproduce a setup. Add `comparison`, `sections`, `evidence`, `owner` and `reviewers` when they help.
2. Load packages with `readAcceptancePackageFile(slug, directory)` or `listAcceptancePackageFiles(directory)` from `/node`; a malformed file throws `AcceptancePackageError` with every issue and the file path.
3. Check the answer with `validateAcceptanceDecisionInput` before recording; it returns codes by field, and the screen chooses the words.
4. Record and read through a store: `createPostgresAcceptanceStore(sql)` from `/postgres` (apply `sql/acceptance.sql` in your migrations), `createMemoryAcceptanceStore` in tests, `createHubspotAcceptanceStore(hubspot)` on a HubSpot record (tickets, deals, contacts, companies or a custom object), or your own implementation proven by a conformance suite.
5. To tie approvals to a version, call `publish(target, { version, commit? })` when the delivery is ready or changes, draw the screen from `review(target)` and send `record` the `version`, `commit` and `seenAnswers` that were on screen. Catch `AcceptanceConflictError`, redraw from `error.review` and let the person answer again.

## Rules

- The file name is the package `slug`: lowercase letters, digits and hyphens, 1 to 80 characters. `slug` inside the file must match the name.
- `origin` is required and is not necessarily a ticket: `kind` is lowercase letters, digits, hyphens and underscores (for example `ticket`, `email`, `call`, `slack`, `ops`, `internal`), `reference` is the opaque identifier or subject in that source and `url` is an optional relative path or `https://` link.
- `approvalTarget.recordId` is opaque to the base; the store decides what it means. `approvalTarget.objectType` optionally names the destination record type (HubSpot `tickets`, `deals`, `contacts`, `companies` or a custom object type such as `2-12345`).
- Links are relative paths (`/deals/1`) or `https://` addresses. The parser refuses `javascript:`, protocol-relative and non-https links.
- The reviewer only judges: prepare the scenario, run the check and leave the exact record and link ready. Use a read-only demo, an existing safe record or `media` instead of asking for test data when the test environment shares production data. Show changed values as numbers in `comparison`, `table` or `metrics`. Prefill the reviewer when there is one and keep approval to one click.
- Preview access is per preview scope (usually the pull request), stable across commits and different for every scope: `deriveAcceptanceAccessCode(secret, scope)`, `verifyAcceptanceAccessCode(code, expectedHash)`, `createAcceptanceAccessSession`/`verifyAcceptanceAccessSession` from `@tropicalhub/kit-acceptance/access`. Gate pages, the decision API and every route that writes the decision; the code is never in a URL or a log.
- `steps` has 1 to 12 checks already performed: `title`, `description`, `expected`, optional `observed` (what the test environment showed), optional `status` (`passed`, `attention` or `pending`; omitted means passed on the screen) and optional `href`/`hrefLabel` to the prepared record. `links` has at most 10 prepared scenarios with `label`, `href` and optional `description` of what opens and what to look at. `comparison` has 2 to 12 columns and at most 500 rows; `evidence` has at most 20 items.
- `sections` has at most 20 ordered blocks: `text` (body, optional tone), `list`, `table`, `metrics`, `code`, `diff`, `media` (relative/https src, required alt, kind image/video/file) and `custom` (`kind` slug plus bounded JSON `data`, rendered by the application). Use them for business rules, impact reports, dry-run diffs, screenshots and any application-specific shape instead of adding fields to the base.
- A decision is `approved` or `changes_requested`; the reviewer has 2 to 120 characters; a change request needs a comment of at least 3 characters; comments are at most 2000 characters. When the package declares `reviewers`, pass that list to `validateAcceptanceDecisionInput` and render only those names: anyone outside it returns `reviewer_not_allowed`.
- The note format is plain text: `[acceptance:<slug>]` on the first line, then localized labels for decision, reviewer, comment, version and recorded date. Use the same `labels` when formatting and parsing. The HubSpot store reads the latest note of this format on the record and ignores unrelated notes.
- Pass `labels` with the project's words and time zone; the defaults are English and UTC.
- `record` returns the answer it created, with `recordedAt` as an ISO instant. `latest` returns the newest by `recordedAt`, or `null` before the first answer.
- Three store levels: `AcceptanceDecisionStore` (`latest`, `record`), `AcceptanceHistoryStore` (adds `history`, oldest first; memory, Postgres, HubSpot) and `AcceptanceVersionedStore` (adds `publish` and `review`; memory, Postgres).
- On a published delivery only answers to the published version count in `latest` and `review`. Publishing another version or commit, a rollback included, leaves earlier answers in `history` and no longer holding; publishing the same pair again changes nothing.
- `record` on a published delivery throws `AcceptanceConflictError` and records nothing: `version_changed` when `version` (and `commit`, if published) differ, `changes_requested_unseen` when an approval would override a request for changes beyond `seenAnswers`. A request for changes on the published version is always recorded.
- `createPostgresAcceptanceStore(tx)`, with a transaction of the application (READ COMMITTED), writes inside it: move your own records in the same transaction as the answer.
- Gate a release on `review().status === "approved"`, never on `latest()`: before the first publication `review` is `pending`, while `latest` still returns the newest answer.
- Take `reviewer` from your own session and check the person's access to the record before calling a store: a store knows `slug`, `objectType` and `recordId`, not organizations or permissions.
- A signed-in reviewer enters a preview with `createAcceptancePass` / `verifyAcceptancePass` from `/access` (key from `deriveAcceptancePassKey(secret, scope)`), sent in a `POST` body; the preview then issues its usual access session. Never give a preview the server secret for this.
- Packages are data. The screen, brand tokens, approval policy (who validates) and seed scenarios belong to the application.

## Tests

`bun test packages/kit-acceptance`; the Postgres tests need `TEST_DATABASE_URL` (`bun run test:pg` starts one) and are skipped without it. The memory and Postgres stores run `runAcceptanceVersionedConformance` and the HubSpot store runs `runAcceptanceHistoryConformance`; both include `runAcceptanceStoreConformance`. The parser, note format, directory loader and access module have their own tests. When a store is added, prove it with the suite of its level.

## Agent skill

This package ships an agent skill in `skills/tropicalhub-kit-acceptance/` (`SKILL.md` with `references/`). Install it with `bunx @tropicalhub/skills install`. Update the skill when the behavior changes.

## The second feature

Another delivery or demand is another JSON package; another origin is another `origin.kind`; another destination is another `AcceptanceDecisionStore` passing the conformance suite. The base does not change for any of them.

## Exports reference

<!-- exports:start (generated by `bun run docs:agents`, do not edit) -->

### `@tropicalhub/kit-acceptance`

- `const ACCEPTANCE_KIND_PATTERN`: Lowercase letters, digits, hyphens and underscores: the kind of a source or destination record type.
- `const ACCEPTANCE_SECTION_TYPES`
- `const ACCEPTANCE_SLUG_PATTERN`: Lowercase letters, digits and hyphens, starting with a letter or digit: the package slug and its file name.
- `const ACCEPTANCE_STEP_STATUSES: readonly AcceptanceStepStatus[]`
- `interface AcceptanceApprovalTarget`: Where the decision store keeps the answer: an opaque record id, an optional destination record type (HubSpot `tickets`, `deals`, `contacts`, `companies` or a custom object type) and an optional public link to it.
- `interface AcceptanceCodeSection`
- `interface AcceptanceComparison`
- `const AcceptanceConflictCode`: Why a published delivery refused an answer.
- `class AcceptanceConflictError extends Error`: An answer refused by a published delivery: nothing was recorded, and `review` is how the delivery stands now.
- `interface AcceptanceCustomSection`
- `interface AcceptanceDecision extends AcceptanceDecisionInput`: One recorded answer.
- `type AcceptanceDecisionFieldErrors`
- `interface AcceptanceDecisionInput`
- `type AcceptanceDecisionInputResult`
- `type AcceptanceDecisionKind`
- `interface AcceptanceDecisionStore`: A destination for decisions: reads the latest answer of a package and records a new one.
- `interface AcceptanceDeliveryVersion`: What is being reviewed: a release number, a commit or a build id, and optionally the commit behind it.
- `interface AcceptanceDiffSection`
- `const AcceptanceErrorCode`: What a refused answer broke, field by field.
- `type AcceptanceField`
- `interface AcceptanceHistoryStore extends AcceptanceDecisionStore`: A decision store that also reads back every answer it kept.
- `interface AcceptanceLink`
- `interface AcceptanceListSection`
- `interface AcceptanceMediaItem`
- `interface AcceptanceMediaSection`
- `interface AcceptanceMetric`
- `interface AcceptanceMetricsSection`
- `interface AcceptanceNoteInput extends AcceptanceDecisionInput`
- `interface AcceptanceNoteLabels`
- `function acceptanceNoteMarker(`: The marker line that identifies a note of this package.
- `interface AcceptanceOrigin`: Where the demand came from: a ticket, an email thread, a call, a Slack conversation, a task or another source.
- `interface AcceptancePackage`
- `class AcceptancePackageError extends Error`: A package declaration refused at boot or load: `issues` tells what to fix, in order.
- `interface AcceptanceReview`: How a delivery stands.
- `type AcceptanceReviewStatus`: `pending` until an answer is given to the published version.
- `type AcceptanceSection`
- `interface AcceptanceStep`
- `type AcceptanceStepStatus`
- `interface AcceptanceStoreRecordInput extends AcceptanceStoreTarget, AcceptanceDecisionInput`
- `interface AcceptanceStoreTarget`: The package and the record that receives its decision.
- `interface AcceptanceTableSection extends AcceptanceComparison`
- `interface AcceptanceTextSection`
- `type AcceptanceTone`
- `interface AcceptanceVersionedStore extends AcceptanceHistoryStore`: A history store that binds answers to a published version.
- `function createMemoryAcceptanceStore(`: The in-memory store: answers kept per package and record in the process, with an injectable clock.
- `const DEFAULT_ACCEPTANCE_NOTE_LABELS: Readonly<AcceptanceNoteLabels>`: English defaults.
- `function formatAcceptanceDate(value: string | number | Date, timeZone`: The human date in the note, `dd/mm/yyyy hh:mm`, in the configured time zone.
- `function formatAcceptanceDecisionNote(`: Builds the plain-text note recorded in the destination: the package marker, the decision, the reviewer, the comment, the app version and commit, and the date in the configured time zone.
- `function isSafeAcceptanceHref(value: string): boolean`: True for a path relative to the current site (`/deals/1`) or an `https://` address, never for `javascript:` or `//`.
- `interface MemoryAcceptanceStoreOptions`
- `function parseAcceptanceDecisionNote(`: Reads a note written by `formatAcceptanceDecisionNote`.
- `function parseAcceptancePackage(raw: unknown): AcceptancePackage`: Checks a package declaration and returns the normalized value.
- `function validateAcceptanceDecisionInput(`: Checks the body of an answer: the decision is one of the two kinds, the reviewer has a name and a request for changes carries a reason.

### `@tropicalhub/kit-acceptance/node`

- `function listAcceptancePackageFiles(directory: string): AcceptancePackage[]`: Reads every active package in the directory, sorted by slug.
- `function parseAcceptancePackageJson(text: string): AcceptancePackage`: Parses JSON text into a package; a JSON syntax error names no file, the caller adds the context.
- `function readAcceptancePackageFile(`: Reads `<directory>/<slug>.json`.

### `@tropicalhub/kit-acceptance/hubspot`

- `function createHubspotAcceptanceStore(`: An `AcceptanceHistoryStore` on records of a HubSpot account.
- `const DEFAULT_NOTE_ASSOCIATION_TYPE_IDS`: HubSpot's default note associations, by object type.
- `interface HubspotAcceptanceStoreOptions`

### `@tropicalhub/kit-acceptance/postgres`

- `function createPostgresAcceptanceStore(`: The decision store on Postgres, with history and versions.
- `interface PostgresAcceptanceStoreOptions`

### `@tropicalhub/kit-acceptance/testing`

- `interface AcceptanceStoreConformanceHarness<`
- `interface AcceptanceStoreConformanceSetup<`
- `function runAcceptanceHistoryConformance(`: The rules of `runAcceptanceStoreConformance`, then those of a store that keeps every answer.
- `function runAcceptanceStoreConformance(`: Runs the store rules against an implementation: empty, record and read, latest wins, packages and records isolated.
- `function runAcceptanceVersionedConformance(`: The rules of `runAcceptanceHistoryConformance`, then those that bind an answer to a published version, including what two answers at once and an answer to a version just replaced come to.

### `@tropicalhub/kit-acceptance/access`

- `const ACCEPTANCE_ACCESS_COOKIE`: Cookie name suggested for the signed access session; the application may use another name or store.
- `const ACCEPTANCE_ACCESS_SESSION_TTL_SECONDS`: How long a signed access session stays valid after the reviewer enters the code.
- `const ACCEPTANCE_PASS_MAX_TTL_SECONDS`: The longest life a pass can be given, and the longest a preview accepts.
- `const ACCEPTANCE_PASS_TTL_SECONDS`: How long a pass is accepted by default: enough to follow a click, too short to be worth keeping.
- `function acceptanceAccessHashForScope(secret: string, scope: string): string`: Hash of the code derived for a scope, ready to configure in the preview of that scope.
- `interface AcceptanceAccessSessionCheck`
- `interface AcceptanceAccessSessionInput`
- `interface AcceptancePass`
- `interface AcceptancePassCheck`
- `interface AcceptancePassInput`
- `function createAcceptanceAccessSession(input: AcceptanceAccessSessionInput): string`: Issues the signed cookie value kept after the reviewer enters the right code.
- `function createAcceptancePass(input: AcceptancePassInput): string`: Issues the pass that opens a preview without asking for its code.
- `function deriveAcceptanceAccessCode(secret: string, scope: string): string`: Derives the access code of a scope from the server secret: the same scope always gets the same code, and another scope or secret gets another code.
- `function deriveAcceptancePassKey(secret: string, scope: string): string`: The key that signs and checks the passes of one scope.
- `function formatAcceptanceAccessCode(input: string): string`: Formats an eight-character code as `XXXX-XXXX`; any other text comes back normalized.
- `function hashAcceptanceAccessCode(code: string): string`: SHA-256 of the normalized code: the value the preview configuration can hold instead of the code itself.
- `function normalizeAcceptanceAccessCode(input: string): string`: Uppercase letters and digits, without spaces and hyphens; other characters are left so the check refuses them.
- `function verifyAcceptanceAccessCode(input: string, expectedHash: string): boolean`: Checks the code the reviewer typed against the configured hash in constant time.
- `function verifyAcceptanceAccessSession(`: True when the cookie was issued for this scope and hash and has not expired.
- `function verifyAcceptancePass(`: What a pass grants in this preview, or null when it is missing, expired, altered or meant for another place.

<!-- exports:end -->

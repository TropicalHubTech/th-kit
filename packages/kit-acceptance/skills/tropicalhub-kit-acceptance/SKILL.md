---
name: tropicalhub-kit-acceptance
description: Guides correct use of @tropicalhub/kit-acceptance, the declarative acceptance package for client review (parseAcceptancePackage and validateAcceptanceDecisionInput from the core, readAcceptancePackageFile and listAcceptancePackageFiles from /node, createPostgresAcceptanceStore from /postgres, createHubspotAcceptanceStore from /hubspot, createMemoryAcceptanceStore from the core, createAcceptancePass and verifyAcceptancePass from /access, the conformance suites from /testing). Use when building a delivery acceptance page, a client acceptance flow, a preview checklist, a before-and-after comparison, an approval tied to a version with its history, opening a preview for a signed-in reviewer, or when recording an accepted-or-changes decision on a HubSpot ticket, deal, contact, company or custom record, and when code imports @tropicalhub/kit-acceptance.
---

# @tropicalhub/kit-acceptance

A delivery or demand gets one package declaration, whatever its origin: a ticket, an email thread, a call, a Slack conversation, a task or another source. The base validates the declaration, checks the answer and records it in a decision store. The application owns the page, its words, the theme, the scenario data and the policy of who may approve.

## The reviewer only judges

- The reviewer's job is to look at the result and say accepted or request changes. Everything else is our work: prepare the scenario, run it in the test environment, leave the exact record and link ready.
- Run the flow yourself before publishing the package. Each step is a check already performed: `title` states what was verified, `description` says how, `expected` is the rule, `observed` is what the test environment showed and `status` is `passed`, `attention` or `pending` (omitted means passed on the screen).
- Never write a step asking the reviewer to create or edit a record, add items, reproduce a setup or compare production with test. If a safe prepared record is not possible (for example, the test environment shares the CRM with production), use a read-only demo, an existing safe record or a capture in `media`; do not ask the reviewer to create test data.
- Put the prepared scenarios in `links` with a `description` of what opens and what to look at there. A screen or flow delivery without a prepared link or media is incomplete.
- When values or prices change, show the numbers: `comparison`, `table` or `metrics` with the case, before, after and difference, including taxes or branch when they explain the change. A price validation without values is incomplete.
- The decision is the main action of the page: when there is one reviewer, prefill it so approval takes one click; ask for a comment only on a change request.

## Preview access

- A preview is not open: the page and the decision API require a code that the team sends to the reviewer with the link. One code per preview scope (normally the pull request), stable across commits of that scope and different for every other scope.
- Derive the code from a server secret and the scope with `deriveAcceptanceAccessCode(secret, scope)` from `@tropicalhub/kit-acceptance/access`; the workflow posts the code in the pull request for the team to send and passes only its hash (or the app derives the hash from the same secret and scope) to the preview.
- Never put the code in the URL or in a query string. The reviewer types it on an access screen; on success the app sets an `httpOnly`, `secure`, `sameSite=lax` cookie signed for that scope until it expires (`createAcceptanceAccessSession`, `verifyAcceptanceAccessSession`).
- Verify with `verifyAcceptanceAccessCode(code, expectedHash)`. Gate the validation pages, the decision API and any other route that exposes the package or writes the decision. Read and write requests share the same session.
- In a deployed preview, fail closed when the secret or hash is missing. Local development and automated tests may run with the gate off. Use the preview host to resolve the scope, not a value supplied by the caller.
- The access screen is the application's design system: brand, short instruction, one code field, one action and a clear error when the code does not match. Never echo the right code on screen or in logs.

## A reviewer already signed in

When your application knows who the reviewer is, do not ask them for the preview code: on the click, check they may review the delivery, issue `createAcceptancePass` and post it to the preview, which checks it with `verifyAcceptancePass` and issues the usual session. Details in [access](references/access.md).

## Steps

1. Declare `acceptance/<slug>.json`: `slug`, `title`, `summary`, `origin: { kind, reference, url? }`, `approvalTarget: { recordId, objectType?, url? }`, prepared `steps`, prepared `links` with `description`, and when useful `comparison`, `sections`, `evidence`, `owner`, `reviewers`.
   - `sections` is the dynamic page body: `text` (with optional tone), `list`, `table`, `metrics`, `code`, `diff`, `media` and `custom`. Prefer these blocks to inventing new top-level fields: business rules go in `table`, impact in `metrics`, dry-run in `diff`, screenshots/docs in `media` with `alt`, and a client-specific widget in `custom` with a registered `kind`.
2. On the server, load the files with `readAcceptancePackageFile(slug, directory)` or `listAcceptancePackageFiles(directory)` from `@tropicalhub/kit-acceptance/node`. A malformed file throws `AcceptancePackageError` with every issue and the file path; let CI validate every file.
3. Accept an answer: call `validateAcceptanceDecisionInput(body, { reviewers: pkg.reviewers })` and map the returned codes (`decision_required`, `reviewer_required`, `reviewer_too_long`, `reviewer_not_allowed`, `comment_required`, `comment_too_long`) to the screen's own text. Do not show raw error messages. When the package declares `reviewers`, show them as a closed choice (a select or radio buttons), prefilled when there is one, never as a free-text field.
4. Store: `createPostgresAcceptanceStore(sql)` from `/postgres` (history and versions; apply `sql/acceptance.sql`), `createHubspotAcceptanceStore(hubspot, { labels, objectType, associationTypeIds, now })` from `/hubspot` (history) or an implementation of one of the store interfaces. Pass `labels` with the project's words and time zone; use the same labels in both directions.
5. Show the latest answer on load with `store.latest({ slug, recordId, objectType })`; record with `store.record({ slug, recordId, objectType, decision, reviewer, comment, version, commit })`. Keep the decision form in the application's design system. On a versioned store, `publish` the version when the delivery is ready or changes, draw from `review`, send `record` the `version`, `commit` and `seenAnswers` that were on screen and handle `AcceptanceConflictError` (`version_changed`, `changes_requested_unseen`) by redrawing from `error.review`. Take `reviewer` from the signed-in session.
6. Tests: `createMemoryAcceptanceStore({ now })` from the core or a fake HubSpot from `@tropicalhub/kit-hubspot`. On every store of your own run the suite of its level from `/testing`: `runAcceptanceStoreConformance`, `runAcceptanceHistoryConformance` or `runAcceptanceVersionedConformance`.

## Pitfalls

- A page that asks the reviewer to operate is a defect: if the reviewer has to create a deal, add items or reproduce steps, the package is not ready. Prepare it, capture it in `media` or link a safe demo instead.
- `steps[].status` is `passed`, `attention` or `pending`; `observed` adds what the environment showed; `links[].description` says what the link opens.

- `origin.kind` is the application's choice (`ticket`, `email`, `call`, `slack`, `ops`, `internal`, ...), not a fixed enum; the base only validates its slug shape and the reference. Do not force every demand into a ticket.
- `recordId` is opaque: for `/hubspot` it is the numeric record id of the target object type (`tickets`, `deals`, `contacts`, `companies` or a custom object). Another store may address its own demand record.
- `approvalTarget.objectType` defaults to `tickets` in the HubSpot store. Declare the real object type, and pass `associationTypeIds` for custom objects or a different note association.
- The file name must equal the package `slug`. The loader refuses a mismatch and ignores files starting with `_` or `.`.
- Links are relative paths or `https://`; the parser refuses `javascript:`, `//host` and `http://`.
- `sections` has at most 20 blocks and each `type` is validated; an unknown type or an unsafe `media` src/href fails with the path to fix. `custom.data` is opaque bounded JSON: validate its shape in the application renderer for that `kind`.
- A change request needs a comment; an approval may have an empty comment. The note parser treats `noComment` as empty. With `reviewers` in the package, a name outside the list is refused with `reviewer_not_allowed`; normalize case and surrounding spaces.
- Notes on a shared record from other integrations are ignored by the marker `[acceptance:<slug>]`; two packages sharing one record never read each other's decision.
- Gate a release on `review().status === "approved"`, not on `latest()`: before a version is published `latest` still returns the newest answer.
- Send `record` the version the screen showed. Reading the published version at submit time approves something the reviewer never saw.
- The latest answer is chosen by `recordedAt`, not by the order the notes come back. The HubSpot store reads `hs_timestamp` and falls back to the record timestamps.
- HubSpot notes use the default associations: tickets `228`, deals `214`, contacts `202`, companies `190`. Override `associationTypeIds` for a custom object or another account association.
- The base ships no visual components; keep the screen, logo, tokens and texts in the application. Never put brand colors or client record ids inside the kit.
- Do not treat a package declaration as a place for personal data: use record ids, codes, units, tax values and links.

## References

| Area                                                | Guide                          |
| --------------------------------------------------- | ------------------------------ |
| package shape, parser, decisions, notes             | [core](references/core.md)     |
| stores, history, versions, directory loader, suites | [stores](references/stores.md) |
| preview access codes, signed sessions and passes    | [access](references/access.md) |

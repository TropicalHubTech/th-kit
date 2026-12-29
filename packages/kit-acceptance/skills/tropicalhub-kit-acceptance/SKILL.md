---
name: tropicalhub-kit-acceptance
description: Guides correct use of @tropicalhub/kit-acceptance, the declarative acceptance package for client review (parseAcceptancePackage and validateAcceptanceDecisionInput from the core, readAcceptancePackageFile and listAcceptancePackageFiles from /node, createHubspotAcceptanceStore from /hubspot, createMemoryAcceptanceStore and runAcceptanceStoreConformance from /testing). Use when building a delivery acceptance page, a client acceptance flow, a preview checklist, a before-and-after comparison, or when recording an accepted-or-changes decision on a HubSpot ticket, deal, contact, company or custom record, and when code imports @tropicalhub/kit-acceptance.
---

# @tropicalhub/kit-acceptance

A delivery or demand gets one package declaration, whatever its origin: a ticket, an email thread, a call, a Slack conversation, a task or another source. The base validates the declaration, checks the answer and records it in a decision store. The application owns the page, its words, the theme, the scenario data and the policy of who may approve.

## Steps

1. Declare `acceptance/<slug>.json`: `slug`, `title`, `summary`, `origin: { kind, reference, url? }`, `approvalTarget: { recordId, objectType?, url? }`, `steps` (each with `expected`), and when useful `comparison`, `sections`, `evidence`, `links`, `owner`, `reviewers`.
   - `sections` is the dynamic page body: `text` (with optional tone), `list`, `table`, `metrics`, `code`, `diff`, `media` and `custom`. Prefer these blocks to inventing new top-level fields: business rules go in `table`, impact in `metrics`, dry-run in `diff`, screenshots/docs in `media` with `alt`, and a client-specific widget in `custom` with a registered `kind`.
2. On the server, load the files with `readAcceptancePackageFile(slug, directory)` or `listAcceptancePackageFiles(directory)` from `@tropicalhub/kit-acceptance/node`. A malformed file throws `AcceptancePackageError` with every issue and the file path; let CI validate every file.
3. Accept an answer: call `validateAcceptanceDecisionInput(body)` and map the returned codes (`decision_required`, `reviewer_required`, `reviewer_too_long`, `comment_required`, `comment_too_long`) to the screen's own text. Do not show raw error messages.
4. Store: `createHubspotAcceptanceStore(hubspot, { labels, objectType, associationTypeIds, now })` from `/hubspot` or an implementation of `AcceptanceDecisionStore`. Pass `labels` with the project's words and time zone; use the same labels in both directions.
5. Show the latest answer on load with `store.latest({ slug, recordId, objectType })`; record with `store.record({ slug, recordId, objectType, decision, reviewer, comment, version, commit })`. Keep the decision form in the application's design system.
6. Tests: `createMemoryAcceptanceStore({ now })` from the core or a fake HubSpot from `@tropicalhub/kit-hubspot`. Run `runAcceptanceStoreConformance(name, setup)` from `/testing` on every store.

## Pitfalls

- `origin.kind` is the application's choice (`ticket`, `email`, `call`, `slack`, `ops`, `internal`, ...), not a fixed enum; the base only validates its slug shape and the reference. Do not force every demand into a ticket.
- `recordId` is opaque: for `/hubspot` it is the numeric record id of the target object type (`tickets`, `deals`, `contacts`, `companies` or a custom object). Another store may address its own demand record.
- `approvalTarget.objectType` defaults to `tickets` in the HubSpot store. Declare the real object type, and pass `associationTypeIds` for custom objects or a different note association.
- The file name must equal the package `slug`. The loader refuses a mismatch and ignores files starting with `_` or `.`.
- Links are relative paths or `https://`; the parser refuses `javascript:`, `//host` and `http://`.
- `sections` has at most 20 blocks and each `type` is validated; an unknown type or an unsafe `media` src/href fails with the path to fix. `custom.data` is opaque bounded JSON: validate its shape in the application renderer for that `kind`.
- A change request needs a comment; an approval may have an empty comment. The note parser treats `noComment` as empty.
- Notes on a shared record from other integrations are ignored by the marker `[acceptance:<slug>]`; two packages sharing one record never read each other's decision.
- The latest answer is chosen by `recordedAt`, not by the order the notes come back. The HubSpot store reads `hs_timestamp` and falls back to the record timestamps.
- HubSpot notes use the default associations: tickets `228`, deals `214`, contacts `202`, companies `190`. Override `associationTypeIds` for a custom object or another account association.
- The base ships no visual components; keep the screen, logo, tokens and texts in the application. Never put brand colors or client record ids inside the kit.
- Do not treat a package declaration as a place for personal data: use record ids, codes, units, tax values and links.

## References

| Area                                                  | Guide                          |
| ----------------------------------------------------- | ------------------------------ |
| package shape, parser, decisions, notes               | [core](references/core.md)     |
| directory loader, HubSpot store, fake and conformance | [stores](references/stores.md) |

---
name: tropicalhub-kit-acceptance
description: Guides correct use of @tropicalhub/kit-acceptance, the declarative acceptance package for client review (parseAcceptancePackage and validateAcceptanceDecisionInput from the core, readAcceptancePackageFile and listAcceptancePackageFiles from /node, createHubspotAcceptanceStore from /hubspot, createMemoryAcceptanceStore and runAcceptanceStoreConformance from /testing). Use when building a delivery acceptance page, a client acceptance flow, a preview checklist, a before-and-after comparison, or when recording an accepted-or-changes decision on a ticket, and when code imports @tropicalhub/kit-acceptance.
---

# @tropicalhub/kit-acceptance

A delivery gets one package declaration. The base validates the declaration, checks the answer and records it in a decision store. The application owns the page, its words, the theme, the scenario data and the policy of who may approve.

## Steps

1. Declare `acceptance/<ticket>.json`: `ticket`, `title`, `summary`, `approvalTarget.recordId`, `steps` (each with `expected`), and when useful `comparison`, `evidence`, `links`, `owner`, `reviewers`.
2. On the server, load the files with `readAcceptancePackageFile(ticket, directory)` or `listAcceptancePackageFiles(directory)` from `@tropicalhub/kit-acceptance/node`. A malformed file throws `AcceptancePackageError` with every issue and the file path; let CI validate every file.
3. Accept an answer: call `validateAcceptanceDecisionInput(body)` and map the returned codes (`decision_required`, `reviewer_required`, `reviewer_too_long`, `comment_required`, `comment_too_long`) to the screen's own text. Do not show raw error messages.
4. Store: `createHubspotAcceptanceStore(hubspot, { labels, now })` from `/hubspot` or an implementation of `AcceptanceDecisionStore`. Pass `labels` with the project's words and time zone; use the same labels in both directions.
5. Show the latest answer on load with `store.latest({ ticket, recordId })`; record with `store.record({ ticket, recordId, decision, reviewer, comment, version, commit })`. Keep the decision form in the application's design system.
6. Tests: `createMemoryAcceptanceStore({ now })` from the core or a fake HubSpot from `@tropicalhub/kit-hubspot`. Run `runAcceptanceStoreConformance(name, setup)` from `/testing` on every store.

## Pitfalls

- `recordId` is opaque: for `/hubspot` it is the numeric ticket id; for another store it is whatever that store addresses.
- The file name must equal the package `ticket`. The loader refuses a mismatch and ignores files starting with `_` or `.`.
- Links are relative paths or `https://`; the parser refuses `javascript:`, `//host` and `http://`.
- A change request needs a comment; an approval may have an empty comment. The note parser treats `noComment` as empty.
- Notes on a shared ticket from other integrations are ignored by the marker `[acceptance:<ticket>]`; two packages sharing one ticket never read each other's decision.
- The latest answer is chosen by `recordedAt`, not by the order the notes come back. The HubSpot store reads `hs_timestamp` and falls back to the record timestamps.
- HubSpot notes are written with the default note-to-ticket association (`228`); override `associationTypeId` only if the account defines another one.
- The base ships no visual components; keep the screen, logo, tokens and texts in the application. Never put brand colors or client record ids inside the kit.
- Do not treat a package declaration as a place for personal data: use record ids, codes, units, tax values and links.
- `runAcceptanceStoreConformance` uses Bun's test runner and registers its own `describe`; call it once per store implementation.

## References

| Area                                                  | Guide                          |
| ----------------------------------------------------- | ------------------------------ |
| package shape, parser, decisions, notes               | [core](references/core.md)     |
| directory loader, HubSpot store, fake and conformance | [stores](references/stores.md) |

---
name: tropicalhub-kit-audit
description: Guides correct use of @tropicalhub/kit-audit, the audit of what people do on a screen and what the server answers (startBrowserAudit and createHttpTransport from /browser, AuditProvider and useAudit from /react and /solid, createServerAudit from /node, createAuditRouteHandler from /next, createHubspotAuditAppender and createAuditHandler from /hubspot, createNdjsonFileTransport from /file, createOtelAuditTransport from /otel, and the th-audit command). Use when the user asks for an audit trail, session recording as text, who changed what on a screen, click or edit history, capture of fetch calls and errors, request correlation between screen and server, slow devices or web vitals of real people, reading the audit of a HubSpot deal, or when code imports @tropicalhub/kit-audit or the older @tropicalhub/audit-* packages. Also use to move from those packages.
---

# @tropicalhub/kit-audit

The screen records events into a session, sends them in batches, and a destination keeps them. The package decides how to record, send, redact and store. The project decides which screens, the labels of its fields, what is personal data and who reads it.

## Steps

1. Screen: `/react` (`AuditProvider`), `/solid` (`createAudit`) or, without a framework, `startBrowserAudit` from `/browser`. Always give `userId`, `version`, `transport` and `ignoreUrl`.
2. Route that receives the batches: `createAuditHandler` from `/hubspot`, `createAuditRouteHandler` from `/next`, or any `AuditTransport` such as `/file` and `/otel`.
3. Server calls in the same timeline, if wanted: `createServerAudit` from `/node`, and `correlation` on the screen only for your own addresses, after checking CORS.
4. Check with `createConsoleTransport()`, which prints instead of sending. With HubSpot, `th-audit read <objectId> --errors`.
5. Tests of the project: `createTestAudit` from `/browser/testing` or `/solid/testing`. No network, no real clock.

Read the guide of the area before changing an integration: `references/<area>.md`, the same text as `th-audit guide <area>`.

| Area                                                  | Guide                                                                                    |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| events, recorder, redaction, mutation auditor, texts  | [core](references/core.md)                                                               |
| what the page captures, sending, correlation          | [browser](references/browser.md)                                                         |
| screens                                               | [react](references/react.md), [solid](references/solid.md)                               |
| server                                                | [node](references/node.md), [next](references/next.md)                                   |
| destinations                                          | [hubspot](references/hubspot.md), [file](references/file.md), [otel](references/otel.md) |
| the `th-audit` command                                | [cli](references/cli.md)                                                                 |
| memory, network and speed of the device of the person | [device-health](references/device-health.md)                                             |
| recipes, reading a problem, tests                     | [operations](references/operations.md)                                                   |
| from the `@tropicalhub/audit-*` packages              | [migration](references/migration.md)                                                     |

## Pitfalls

- Without `ignoreUrl`, the audit records its own sending.
- A body, a query, a token or a password never goes into `record(kind, text)` either: the text is yours, and so is what it carries.
- The mutation auditor records the value of an edited field, unless the field is in `redactedFields` or its scope in `redactedScopes`. Name the ones that hold personal data before turning it on.
- `userId` comes from the screen. For proof, take the person from the session on the server.
- A `restartKey` that is a new object on every render opens a session on every render. Use a string or a number.
- The labels of the stored record are Portuguese, and are the format of data that already exists. Do not translate them.
- `/node`, `/next/instrumentation`, `/hubspot`, `/file` and `/cli` use Node and do not go into a browser bundle.
- After an update, a development server may go on serving the old copy: compare `AUDIT_VERSION` with the installed version, and start Vite with `--force`.
- Whether free text may be recorded, for how long, and who reads it are decisions of the project: ask, do not choose.

# Core: package, decision and note

`parseAcceptancePackage(raw)` returns the normalized `AcceptancePackage` or throws `AcceptancePackageError` with every issue. It checks the slug, the required `origin` (`kind`, `reference`, optional safe `url`), the destination target (`recordId`, optional `objectType`, optional safe `url`), ranges and safe links, and does not read files.

`validateAcceptanceDecisionInput(raw)` returns either `{ ok: true, value }` with trimmed text or `{ ok: false, fieldErrors }` with `AcceptanceErrorCode` values. A change request requires at least 3 characters of comment; an approval may be empty.

`formatAcceptanceDecisionNote(input, { labels })` writes the plain-text note; `parseAcceptanceDecisionNote(slug, body, recordedAt, { labels })` reads it back or returns `null` when the marker or decision does not match. `DEFAULT_ACCEPTANCE_NOTE_LABELS` are English with UTC; override any label and the time zone per project.

The marker is `[acceptance:<slug>]`. The version line accepts `version`, `commit`, both (`version (commit hash)`) or neither (`not informed`). Dates in the note are human-readable in the chosen time zone; `recordedAt` comes from the store metadata.

`origin` is open-ended on purpose: `kind` is a short slug such as `ticket`, `email`, `call`, `slack`, `ops` or `internal`, `reference` is the opaque identifier or subject in that source, and `url` is optional. The package never assumes the demand came from a ticket.

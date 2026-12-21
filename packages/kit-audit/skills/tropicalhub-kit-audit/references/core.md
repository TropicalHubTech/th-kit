# Core

The root of `@tropicalhub/kit-audit` is the engine of the audit: a session recorder with batching, retry and de-duplication, the transport contract, personal-data redaction, sampling and the mutation auditor. Pure TypeScript, no DOM and no Node APIs.

Use it directly for code that is neither a browser screen nor a Node HTTP server (a worker, a desktop shell, a script), to write a custom `AuditTransport`, to tune privacy or language, and to test code that records events. A screen uses `/browser` (or `/react`, `/solid`), a server uses `/node` (or `/next`); they wire this recorder to real events. It is not an application log or a metrics library: it is the trail of what the person did and what the server answered.

## Events and batches

An event is `{ n, at, kind, text }`: arrival number, epoch milliseconds, a kind and ONE sentence. The kinds are `open`, `click`, `edit`, `remote`, `api`, `error`, `warn`, `info`, `nav` and the opt-in `device`, `bench`, `health` (`AUDIT_KINDS`). `n` is assigned when the event leaves the buffer; the destination uses it to drop repeats, and a lost event shows as a gap.

`record(kind, text, at?)` cleans the text, then cuts it. Control characters become a space, the redactor runs, then the text is cut at 320 characters (`AUDIT_LIMITS.textCharacters`) with an ellipsis, so a value split by the cut cannot escape. Events go out as an `AuditBatch`: `schemaVersion`, `sessionId`, `sentAt`, `openedAt`, `userId`, `userName?`, `version`, `screen`, `source?` (`"browser"` or `"node"`) and `events`.

Limits (`AUDIT_LIMITS`): buffer of 400 events, batches of up to 120 events or 20,000 characters, event numbers up to 1,000,000. When the buffer overflows, the oldest non-error event leaves first and a sentence from `locale.droppedEvents` reports the loss. `AUDIT_SCHEMA_VERSION` is 1; a batch without it is version 1.

## The recorder

```ts
import { createAuditRecorder, createConsoleTransport } from "@tropicalhub/kit-audit";

const recorder = createAuditRecorder({
  sessionId: "sess-abc123",
  openedAt: Date.now(),
  userId: () => "user-42", // declared by the app, NEVER verified
  version: "1.0.0",
  transport: createConsoleTransport(), // prints, sends nothing
});

recorder.record("click", 'Clicked "Save"');
await recorder.flush();
// [audit sess-abc123 #1 14:02:59 click] Clicked "Save"   (time in UTC)
```

| Option                          | Default          | What it does                                                                                        |
| ------------------------------- | ---------------- | --------------------------------------------------------------------------------------------------- |
| `sessionId`, `openedAt`         | required         | Identity and opening time of the session. `sessionId` is also the default sampling seed.            |
| `userId`, `version`             | required         | `userId` is a function read on every batch; a throwing one yields an empty id.                      |
| `transport`                     | required         | Where batches go.                                                                                   |
| `userName`, `screen`            | omitted, empty   | Functions read on every batch. Send `userName` only outside production.                             |
| `source`                        | omitted          | `"browser"` or `"node"`, copied into each batch.                                                    |
| `sanitizeText`                  | default redactor | Cleans every text before the cut. `false` turns redaction off (an explicit decision).               |
| `sampleRate`, `sampleSeed`      | `1`, session id  | Share of sessions recorded, decided once.                                                           |
| `enabled`                       | always on        | Asked before every send. `false` pauses delivery and keeps the buffer. A throwing switch is `true`. |
| `locale`                        | `ptBR`           | Words of the sentences the core writes.                                                             |
| `now`, `setTimer`, `clearTimer` | system clock     | Injectable timers (see Testing).                                                                    |

The handle has `record`, `flush`, `finalize`, `stop`, `onBeforeFlush(hook)` and the read-only `stopped`, `sampled` and `buffered`. Session ids must be 6 to 64 characters of `A-Z a-z 0-9 _ -` for the HubSpot destination, and at most 60 when a server session pairs with the browser one (the server appends `-srv`).

## Delivery

Batches leave every 12 s (`AUDIT_TIMING.flushIntervalMs`), 1.5 s after an `error` (at most once per 5 s), and 1 s after the buffer reaches 60 events. The in-flight batch is frozen: a failed send retries the exact same batch while new events wait. A failed send waits 5 s, then doubles up to 60 s; a batch is abandoned after 6 consecutive retryable failures. Three consecutive refusals, or one fatal answer, stop the session for good (`recorder.stopped`) and discard the buffer. `record` never throws, never makes the caller wait and never audits itself.

`finalize({ force })` delivers what is buffered without waiting, for page exit or shutdown. Without `force` it runs at most once per 2 s and keeps the batch so the next flush resends it if the beacon was lost. `stop()` DISCARDS the buffer: call `finalize({ force: true })` or `await flush()` first.

Identical consecutive `click`, `nav`, `error`, `warn` and `info` lines within 1.5 s collapse into `base (×N)`. This is expected, not a duplicate.

## Transport

A transport is `send(batch, { keepalive? })` returning `{ ok: true }`, `{ ok: false, retry: true }` or `{ ok: false, retry: false, fatal? }`. A throw counts as a retryable failure. `classifyHttpStatus` maps 2xx to ok, 404 and 405 to fatal (the recorder stops), 408, 429 and 5xx to retry except 500 and 502, which are refusals, and anything else to refused. An optional `beacon(batch) => boolean` delivers after the page dies; when it returns `false` the recorder falls back to `send(batch, { keepalive: true })`. The browser takes 64 KiB at once on the way out: with `force`, what it refused goes again as a normal `send`, which arrives when only the screen closed and is lost when the page did.

```ts
import {
  classifyHttpStatus,
  createAuditRecorder,
  type AuditTransport,
} from "@tropicalhub/kit-audit";

const transport: AuditTransport = {
  send: async (batch, options) => {
    try {
      const response = await fetch("https://audit.example.com/batches", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(batch),
        keepalive: options?.keepalive === true,
      });
      return classifyHttpStatus(response.status);
    } catch {
      return { ok: false, retry: true };
    }
  },
};

createAuditRecorder({
  sessionId: "sess-abc123",
  openedAt: Date.now(),
  userId: () => "user-42",
  version: "1.0.0",
  transport,
});
```

`createConsoleTransport({ log?, prefix? })` prints each event once (a resent batch prints nothing twice), already redacted; the prefix defaults to `audit`.

## Privacy

The default redactor replaces e-mail, CPF, CNPJ and Brazilian phone numbers with `[e-mail]`, `[cpf]`, `[cnpj]` and `[telefone]`. CPF and CNPJ need valid check digits unless written with punctuation (`isValidCpf`, `isValidCnpj`), so ordinary numbers stay. A function passed as `sanitizeText` REPLACES the default; a function that throws drops the event, it is never stored raw. Build on the default with `createTextRedactor`:

```ts
import { createAuditRecorder, createTextRedactor } from "@tropicalhub/kit-audit";
import { createCollectingTransport } from "@tropicalhub/kit-audit/testing";

const redact = createTextRedactor({
  phone: false, // email, cpf, cnpj and phone are all on by default
  custom: [{ pattern: /order-\d+/, replacement: "[order]" }],
  placeholders: { email: "[email]" },
});
redact("Write to someone@example.com about order-123"); // "Write to [email] about [order]"

createAuditRecorder({
  sessionId: "sess-abc123",
  openedAt: Date.now(),
  userId: () => "u1",
  version: "1.0.0",
  transport: createCollectingTransport(),
  sanitizeText: redact,
});
```

Rules that never change:

- Never record a password, token, body value or query string. Record the method, the path without the query, field NAMES and the status.
- Personal data is recorded only as "filled" or "empty".
- `userId` is declared and never verified: never present it as identity. Derive a verified id on the server if the project needs one.
- `sanitizeText: false` writes whatever people type to the record. Whether that is allowed (legal basis, notice, retention, access) is a decision of the project.

### Describing requests

`describeRequest(request, options)` turns a finished call into a line, or `null`. Only writes (`POST`, `PATCH`, `PUT`, `DELETE`), failures (status 0 or 4xx/5xx) and reads slower than `slowReadMs` (default 4000) produce a line; a fast successful read leaves none. Options: `locale` (required), `ignorePaths` (matched on the path before masking; use for routes whose path carries personal data), `readByPost` (POSTs that are reads), `slowRequestMs` (off by default: a successful call at or above it becomes a `warn` with only method, path and time), `slowReadMs`, `maxBodyKeys` (14), `inspectBody` (name a target and the object whose keys are listed), `maskOpaquePaths` (on: 24+ character hex, base64url or UUID segments, JWTs and known token prefixes become `:opaque`) and `sanitizeText`. Body values are never read, only the keys. `pathWithoutQuery`, `maskOpaqueSegments` and `withLazyBody` are the building blocks.

## Sampling and the kill switch

`sampleRate` is decided once from `sampleSeed` (the session id by default) with a stable hash: the same id always gets the same answer. `0` records and sends nothing (`recorder.sampled === false`). Use the SAME rate on the browser and the server so both halves of a session are kept or dropped together. `isSessionSampled(seed, rate)` exposes the decision. `enabled: () => flags.auditEnabled` is asked before every send; the paused buffer keeps up to 400 events and the oldest non-error ones go first.

## Language

Sentences the core writes come from an `AuditLocale`; the default is `ptBR`, exported with `requestPtBR` and `deviceHealthPtBR` from `@tropicalhub/kit-audit/locale/pt-br` (the root exports only the locale types). The adapters add their own locales (`browserLocale` and `device.locale` on the screen, `requestLocale` on the server): changing only `locale` leaves clicks, errors and request lines in Portuguese. Text you pass to `record` is yours and is stored as written, after redaction. The labels of the stored HubSpot record and the output of `th-audit` stay Portuguese whatever you choose here.

```ts
import type { AuditLocale, DeviceHealthLocale, RequestLocale } from "@tropicalhub/kit-audit";

const plural = (count: number, one: string, many: string): string => (count === 1 ? one : many);

export const en: AuditLocale = {
  emptyValue: "empty",
  yesValue: "yes",
  noValue: "no",
  invalidNumber: "invalid",
  filledValue: "filled",
  decimalSeparator: ".",
  repeated: (base, count) => `${base} (×${count})`,
  droppedEvents: (count) =>
    `the screen dropped ${count} ${plural(count, "event", "events")} because of too much activity`,
  edit: (label, before, after) => `${label} ${before} → ${after}`,
  serverReturn: (entries, details, rest) =>
    `server return changed ${entries} ${plural(entries, "line or field", "lines or fields")}: ${details}${rest > 0 ? ` (+${rest} changes)` : ""}`,
  bulkUpdate: (entries, details, rest) =>
    `bulk update changed ${entries} ${plural(entries, "line or field", "lines or fields")}: ${details}${rest > 0 ? ` (+${rest} changes)` : ""}`,
  line: (position, code) => {
    const label = position >= 0 ? `line ${position + 1}` : "line";
    return code ? `${label} (code ${code})` : label;
  },
  linesAdded: (count, where, listed) =>
    `${count === 1 ? "line added" : `${count} lines added`}${where}: ${listed}`,
  lineAddedAfter: (position) => ` after line ${position}`,
  lineAddedBefore: (position) => ` before line ${position}`,
  linesRemoved: (count, how, listed, reason) =>
    `${plural(count, "line", "lines")} ${how}: ${listed}${reason ? ` · reason ${reason}` : ""}`,
  documentReplaced: (lineCount) =>
    `document loaded with ${lineCount} ${plural(lineCount, "line", "lines")}`,
};

export const requestEn: RequestLocale = {
  noResponse: "no response",
  abortedRequest: "timed out or request cancelled",
  requestFields: (target, keys) => {
    const list = keys.length > 0 ? ` fields: ${keys.join(", ")}` : "";
    return target ? ` · ${target}${list}` : list ? ` ·${list}` : "";
  },
  requestId: (id) => ` · req ${id}`,
  slowRequest: (method, path, ms) => `slow request: ${method} ${path} (${ms} ms)`,
};

// The part BEFORE the key=value pairs; keep it free of "=".
export const deviceHealthEn: DeviceHealthLocale = {
  device: "device profile",
  bench: "processor speed test",
  health: "device health",
};
```

`linesRemoved` receives `how` as `"removed"` or `"deleted"`, so the English word is the value itself. The browser locale extends `RequestLocale`; spread `browserPtBR` from `/browser` and override only what you translate.

## Form and line edits

`createMutationAuditor` turns store changes into lines. Typing in one field collapses into one edit after 1.2 s of quiet (`AUDIT_TIMING.editQuietMs`); past 40 open edits at once (an import) it becomes one bulk summary; changes with `source: "remote"` (the return of a server calculation) collapse into one summary after `burstQuietMs` of silence (default 800). Read the "before" value BEFORE applying the change.

```ts
import { createAuditRecorder, createMutationAuditor } from "@tropicalhub/kit-audit";
import { createCollectingTransport } from "@tropicalhub/kit-audit/testing";
import { ptBR } from "@tropicalhub/kit-audit/locale/pt-br";

const transport = createCollectingTransport();
const recorder = createAuditRecorder({
  sessionId: "sess-abc123",
  openedAt: Date.now(),
  userId: () => "u1",
  version: "1.0.0",
  transport,
});
const auditor = createMutationAuditor({
  record: recorder.record,
  locale: ptBR, // required
  fieldLabels: { note: "Note" },
  redactedFields: ["email"], // recorded as filled or empty, never the value
  lineFields: { code: "sku" }, // item field that names a line (default: "code")
});
recorder.onBeforeFlush(auditor.flushAll); // close pending edits before each batch

auditor.fieldsUpdate("Header", { note: "a" }, { note: "b" }); // Header Note "a" → "b"
auditor.itemUpdate({ item: { id: "1", sku: "A-1", qty: 1 }, index: 2, patch: { qty: 3 } });
// linha 3 (cód A-1) qty 1 → 3
await recorder.flush();
```

Methods: `fieldsUpdate(scope, before, patch, source?)`, `itemUpdate({ item, index, patch, source?, redactFields? })`, `linesAppended`, `lineInsertedAfter`, `linesInsertedBefore`, `lineRemoved`, `linesRemoved(lines, how, source?, reason?)`, `documentReplaced(lineCount)` and `flushAll()`. Lines list at most 4 items, then `(+N)`; a removal reason is redacted and cut at 40 characters. Whole sections that hold personal data go in `redactedScopes` (a `Set`). `how` is `"removed"` or `"deleted"`; the Portuguese spellings `"removida"` and `"excluida"` still work, are deprecated and warn once outside production. Options also include `derivedField` (a `RegExp` for fields the screen recalculates, skipped on item updates), `untrack` (wraps every store read, for example Solid's) and `sanitizeText`. Only `lineFields.code` is written to the record today.

`installMutationAuditor(auditor)` and `activeMutationAuditor()` keep one shared auditor for store code far from the setup.

## Reporting from deep code

`installAuditSink(sink)` installs ONE module-level sink and returns the function that removes it; `recordAudit(kind, text, at?)` reports to it and does nothing when none is installed; `auditActive()` lets callers skip building expensive text. `startBrowserAudit` installs its recorder here.

```ts
import { auditActive, installAuditSink, recordAudit } from "@tropicalhub/kit-audit";

const remove = installAuditSink((kind, text) => console.log(kind, text));
if (auditActive()) recordAudit("info", "Imported 12 rows");
remove();
```

## Device health

The root also exports the pure half of the opt-in device telemetry: formatting and parsing the `device`, `bench` and `health` lines, the bottleneck verdict, device class, alerts and fleet analyses. Read `device-health.md` before using it. A destination that validates `kind` must learn `device`, `bench` and `health` before a screen sends them.

## Testing

Import from `@tropicalhub/kit-audit/testing`, never from app code. `createFakeClock(start?)` returns `now`, `setTimer`, `clearTimer`, `advance(ms)` and `pendingTimers`, and spreads into any option that takes timers. `createCollectingTransport()` keeps deep copies in `batches`; `respondWith(a, b)` hands results out in order and the last one repeats.

```ts
import { createAuditRecorder } from "@tropicalhub/kit-audit";
import { createCollectingTransport, createFakeClock } from "@tropicalhub/kit-audit/testing";

const clock = createFakeClock();
const transport = createCollectingTransport();
const recorder = createAuditRecorder({
  ...clock,
  sessionId: "sess-test01",
  openedAt: clock.now(),
  userId: () => "user-1",
  version: "0.0.0-test",
  transport,
});

recorder.record("click", 'Clicked "Save"');
await clock.advance(12_000); // the flush interval fires, no real waiting
console.log(transport.batches[0]?.events[0]?.text); // Clicked "Save"
transport.respondWith({ ok: false, retry: true }, { ok: true });
```

Without a fake clock the first batch leaves only after 12 s (an `error` after 1.5 s), so await `recorder.flush()` or `clock.advance(...)` before asserting.

## Diagnosing

- Nothing arrives: check `recorder.sampled`, `enabled()` returning `false` and `recorder.stopped` (the destination gave up).
- Text left unredacted: `sanitizeText: false` was passed, or a custom function replaced the default.
- Repeated lines become `(×N)`: coalescing, not duplication.
- `AUDIT_VERSION` is the installed version of the package; compare it when a stale development cache is suspected.

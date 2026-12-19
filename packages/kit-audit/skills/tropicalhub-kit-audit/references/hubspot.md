# HubSpot

`@tropicalhub/kit-audit/hubspot` keeps the audit record in one multi-line text property of a HubSpot object (a deal by default), writes it safely from a route, and reads it back as text, numbers, JSON or a search across objects.

Server only: the token is a secret, so never import this subpath in a browser bundle. The property (default `auditoria`) must already exist in the portal as a multi-line text property of that object type, and the token must be able to read and write the object type. Use `/file` or `/otel` when there is no HubSpot object.

## Minimal use

```ts
import {
  createAuditHandler,
  createFormatProfile,
  createHubspotAuditAppender,
  createHubspotClient,
} from "@tropicalhub/kit-audit/hubspot";

// One profile for writing and for reading. Build everything once, at module scope.
export const profile = createFormatProfile();
const client = createHubspotClient({ token: process.env["HUBSPOT_ACCESS_TOKEN"] });
const appender = createHubspotAuditAppender({
  request: client.request,
  objectType: "deals",
  property: "audit_log",
  profile,
  nodeEnv: process.env["NODE_ENV"],
  neverWrite: ["dealname", "hs_lastmodifieddate"],
});
export const handler = createAuditHandler(appender);

// Route glue with the standard Request. text() accepts JSON and the text/plain body that the
// browser sends when the tab closes.
export async function auditRoute(request: Request, objectId: string) {
  const { status, json } = await handler(objectId, await request.text());
  return Response.json(json, { status });
}
```

Point the browser at it with `createHttpTransport` from `/browser`, with a `url` that ends in the object id, and give `ignoreUrl` that route. In Next.js App Router, call the handler from your own route file as above: `createAuditRouteHandler` from `/next` takes a transport and has no object id, so it is not the HubSpot route.

The route is a write door. The handler caps neither the body size nor who may call it: authenticate the caller, cap the body, and check that the user may touch that object id. A body parser that only reads JSON must also accept `text/plain`, or the batch sent when the page closes is answered 400. `userId` is declared by the screen and never verified.

## The appender

`createHubspotAuditAppender(config)` returns `{ append(objectId, body) }`. Each call reads the property, merges the new events and patches the property back: the server does the merge, not the screen.

| Option                   | Default                   | What it does                                                                                                |
| ------------------------ | ------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `request`                | required                  | `client.request` of `createHubspotClient`.                                                                  |
| `objectType`             | `deals`                   | HubSpot object type in the path.                                                                            |
| `property`               | `auditoria`               | The only property this appender writes. Never "last modified by".                                           |
| `profile`                | `DEFAULT_FORMAT_PROFILE`  | Title, gzip prefix, labels, time zone and limits. Pass the profile your stored data already uses.           |
| `now`                    | `Date.now`                | Clock in ms, for tests.                                                                                     |
| `environmentLabel`       | `defaultEnvironmentLabel` | Maps `nodeEnv` to the header word: `produção` for `production`, `homologação` for anything else.            |
| `nodeEnv`                | none                      | Only `production` ignores the user name sent by the screen.                                                 |
| `resolveUserName`        | empty name                | Display name of a user id, asked only when the batch has none. 2 s deadline, cleaned, cut to 60 characters. |
| `neverWrite`             | none                      | Properties that must never be written. Creation throws if `property` is on the list.                        |
| `onPrune`, `onNearLimit` | none                      | Observation hooks. They get ids and sizes, never event text; errors inside them are swallowed.              |

`onPrune` receives `{ objectId, sessionId, budget, size, compressed }`; `onNearLimit` receives `{ objectId, sessionId, budget, size, ratio }` on every write above 80% of the budget. `append` resolves to `{ stored, duplicate, pruned?, compressed?, size? }`; a resent batch gives `{ stored: 0, duplicate: true }` and writes nothing.

### What a batch must look like

The body is `{ sessionId, userId, userName?, version, screen?, openedAt?, sentAt?, events: [{ n, at, kind, text }] }`. The transport validates it and cleans it:

- `sessionId`: 6 to 64 characters of `A-Z a-z 0-9 _ -`. Object id: digits only (up to 20; leading zeros are ignored). Otherwise 400.
- `userId`: only `^\d{1,20}$` is kept. A UUID or an e-mail is stored as empty (`usuário -` in the header). Map to a numeric id, or accept an anonymous user.
- `events`: at most 200 per batch (the rest is dropped). Each `n` must be an integer from 1 to 1,000,000 and unique inside the batch, `text` a non-empty string. Invalid events are skipped; a batch with none is a 400. A `schemaVersion` other than `1` is a 400.
- `text`: control characters become spaces, it is one line, and it is cut at 320 characters with an ellipsis. An unknown `kind` is stored as `info`.
- `version`: cut to 20 characters, `?` when empty. `userName`: cut to 60, with `·`, `(` and `)` removed. `screen`: only `1280x720` shaped values.
- Times: `at` is shifted by the gap between the server clock and `sentAt` (the device clock at each send attempt), then clamped to 60 s in the future and 24 h in the past, so a wrong device clock cannot scramble the timeline.
- `n` must increase. An event whose `n` is not above the highest `n` stored for the session (the `eventos` counter of its header) counts as already seen and is dropped: that is what makes resends safe, and it also drops a late batch with lower numbers. A jump in `n` that no lines fill produces a warning line.

## Stored format

Default profile; the labels and words are Portuguese by contract. Quote and search them as they are.

```text
Registro de auditoria (formato 2)

## sess-abc123 · 01/12/2026 12:00:00 · usuário 7 (Ana) · produção · v1.0.0 · 1280x720 · eventos 4 · erros 1
12:00:00 clique clicou em "Salvar"
12:00:01 api    POST /api/orders → 500 (840 ms)
12:00:01 ERRO   TypeError: x is undefined
12:00:03 aviso  2 eventos não chegaram (limite da tela, falha de envio ou omitidos por tamanho)
--- 02/12/2026
00:00:05 info   unknown kind
```

- Line 1 is `${title} (formato 2)`. The parser accepts any `(formato N)`, and the older `seq` instead of `eventos` in the header.
- One `## ` header per session: id, opened-at, `usuário <numeric id or ->` plus ` (<name>)` when there is a name, environment, `v<version>`, screen size or `-`, `eventos <highest n received>`, `erros <count>`.
- One line per event: `HH:MM:SS`, the label padded to `labelWidth` (7), then the text. A change of day inserts `--- dd/MM/yyyy`. Clocks are in the profile `timeZone`.
- The warning line is `1 evento não chegou (...)` or `N eventos não chegaram (limite da tela, falha de envio ou omitidos por tamanho)`.
- Text that is not ours, before the first session, is kept as a preamble (at most 20 lines of 500 characters), never lost.

| Kind     | Label    | Kind     | Label   |
| -------- | -------- | -------- | ------- |
| `open`   | `abre`   | `warn`   | `aviso` |
| `click`  | `clique` | `info`   | `info`  |
| `edit`   | `edita`  | `nav`    | `vai`   |
| `remote` | `recebe` | `device` | `disp`  |
| `api`    | `api`    | `bench`  | `bench` |
| `error`  | `ERRO`   | `health` | `saude` |

The server half of a session is a sibling session named `<browserSessionId>-srv` with its own numbering. Readers weave the two by time.

The opt-in kinds `device`, `bench` and `health` (labels `disp`, `bench`, `saude`) are not counted as events by the summary. A server on an older build stores them as `info`, and a custom validator that rejects unknown kinds drops the batch: deploy the server before turning the browser `device` option on.

### Profile

`createFormatProfile(overrides)` validates and freezes the format. It throws `TypeError` or `RangeError` for a label or word with whitespace, a number that is not a positive integer, an unknown time zone, or a `storedBudget` not below `propertyMaxCharacters`.

Fields and defaults: `title` (`Registro de auditoria`, single line), `compressedPrefix` (`th-gzip-v1:`, one token), `readPrefixes` (none; accepted on read only, never written), `timeZone` (`America/Sao_Paulo`), `labels` (table above, partial overrides, one token each), `labelWidth` (7), `headerWords` (`{ user: "usuário", events: "eventos", errors: "erros" }`, one token each), `storedBudget` (60000 characters), `propertyMaxCharacters` (65536, HubSpot's limit), `maxEventNumber` (1000000), `maxEventsPerBatch` (200) and `maxTextCharacters` (320).

Write and read with the same profile. On a record that already has data, a new `compressedPrefix` without the old one in `readPrefixes` makes a compressed record read as plain text, and the next write replaces the history with the new session only: always keep the old prefix in `readPrefixes`. A new `title`, `headerWords`, `labels` or `timeZone` loses nothing but mixes two formats in one record, and summaries may miscount: decide once.

Fixed Portuguese text the profile cannot change, and that the summary parser matches: `(formato 2)`, the lost-events line, `⋯ N eventos omitidos` (`⋯ 1 evento omitido`), `## ⋯ N sessões omitidas por limite de tamanho (<from> a <to>)`, the unreadable-record note, the 400 message, the marks `[tela]` and `[srv] `, and the code `AUDIT_DEAL_NOT_FOUND` even for objects that are not deals. Only `produção` and `homologação` can be replaced, through `environmentLabel`. Never translate or post-process a stored value.

## Size, compression and pruning

The value is plain while `max(characters, UTF-8 bytes)` is within `storedBudget` (60,000), so accented text compresses earlier. Above that it becomes `<compressedPrefix>` plus gzip (level 6) in base64, and must fit the budget as a string. The HubSpot UI cannot read a compressed value: use the reader or the CLI. The text is never accepted above 1,000,000 characters on write, and a value that decodes to more than 8,000,000 bytes is treated as corrupt on read.

When even the compressed text does not fit, the record shrinks in a fixed order, each step only if the previous one was not enough. "Middle" sessions are all but the first, the two most recent and the one that just received the batch.

1. `saude` lines of sessions without errors (not the one just written) become a `⋯ N eventos omitidos` marker.
2. Middle sessions without errors are dropped, oldest first, as few as needed.
3. Middle sessions with errors keep their first 8 and last 12 lines and 12 lines around each error (the first and last 5 errors only).
4. Middle sessions with errors are dropped, oldest first.
5. Every session shrinks in five steps, from head 20, tail 40, context 15 and 10 errors down to head 1, tail 1, context 0 and 1 error. Date marks, the first `disp` line and the last `bench` line stay.
6. Only the current session survives, with its last 60, 30, 15, 8, 4, 2, 1 or 0 lines.

Dropped sessions become one `## ⋯ N sessões omitidas ...` block placed after the first session. The first session, the two newest and the session that just wrote are the last to shrink, and errors are the last lines cut. A result that still does not fit is never written empty: the append fails with `AUDIT_INTERNAL`.

A compressed value that cannot be decoded is never overwritten: the appender fails with `AUDIT_INTERNAL` and writes nothing. `appendAuditBatch`, the pure function behind the appender, instead discards an unreadable current value and writes a note (`(o registro anterior estava ilegível e foi descartado em <date>)`): use the appender, not the function, against live data.

## Concurrency and limits

- Batches of one object run one at a time in a per-process queue, so two tabs or users do not trample each other inside a process. At most 20 batches are pending per object (the running one counts); the next gets 429 `AUDIT_BUSY` before any call to HubSpot.
- Each HubSpot call (a GET, then a PATCH of the one property) has a 15 s deadline. The appender never waits for a 429: the sender keeps the batch and repeats.
- HubSpot has no conditional write. Two processes writing the same object (staging and production on one portal, or an old instance draining during a deploy) can step on each other, and the loser's batch vanishes without an error. The record is never corrupted, and the hole shows up later as "N eventos não chegaram". Use one writing process per object, or one property per environment. Serverless functions share no queue.
- In production the name comes only from `resolveUserName`. Outside production the name sent by the screen is accepted, and the resolver runs only when none was sent.
- The record is visible to every HubSpot user who can see the object. Redaction happens in the recorder (default: e-mail, CPF, CNPJ, phone), not here, and `sanitizeText: false` writes text in clear (a LGPD risk the project owns).

## Handler statuses

`createAuditHandler(appender)` turns `(objectId, body)` into `{ status, json }`, with no framework attached. `body` is an object or the text of a JSON body; text that is not JSON counts as an empty body.

| Status | `json`                                                               | When                                                                                                                                                                                            |
| ------ | -------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 200    | `{ ok: true, stored, duplicate, pruned, compressed, size }`          | Written. A resend is `{ ok: true, stored: 0, duplicate: true }`.                                                                                                                                |
| 400    | `{ error: "AUDIT_INVALID_REQUEST", message }`                        | Non-numeric object id, bad `sessionId`, no valid events, unknown `schemaVersion`, body not JSON. The message is fixed Portuguese: `dealId numérico, sessionId e events com n são obrigatórios`. |
| 404    | `{ error: "AUDIT_DEAL_NOT_FOUND", upstreamStatus: 404 }`             | HubSpot answered 404: no such object for that `objectType`.                                                                                                                                     |
| 429    | `{ error: "AUDIT_NOT_SAVED", upstreamStatus: 429 }`                  | HubSpot rate limit. Repeat later.                                                                                                                                                               |
| 429    | `{ error: "AUDIT_BUSY", message: "too many pending audit batches" }` | More than 20 batches pending for one object in this process.                                                                                                                                    |
| 503    | `{ error: "AUDIT_NOT_SAVED", upstreamStatus? }`                      | HubSpot 5xx, network failure or timeout. `upstreamStatus` is present only when HubSpot answered.                                                                                                |
| 502    | `{ error: "AUDIT_NOT_SAVED", upstreamStatus }`                       | Any other HubSpot refusal (400, 401, 403...): token, scope or property problem. Repeating changes nothing.                                                                                      |
| 500    | `{ error: "AUDIT_NOT_CONFIGURED" }`                                  | No token (`HUBSPOT_TOKEN_MISSING` in the client).                                                                                                                                               |
| 500    | `{ error: "AUDIT_INTERNAL" }`                                        | The record itself failed: unreadable compressed value, or a value that cannot fit.                                                                                                              |

Raw HubSpot messages never reach the client: only a stable code, the `AUDIT_BUSY` message and the status HubSpot answered. A 404 usually means the object does not exist for that `objectType` or the route is not mounted: check that before blaming the screen. Pass the statuses through unchanged. The browser recorder classifies by status: 2xx is done, 404 and 405 end the session for good, 500 and 502 are not repeated (three refusals in a row end the session), 408, 429 and other 5xx are repeated, any other status drops the batch.

## The client

`createHubspotClient({ token, fetch?, baseUrl?, maxRetries?, sleep?, now? })` returns `{ request(method, path, data?, options?) }`. Call options: `timeoutMs` (no deadline by default), `retryOn429` (default `true`), `maxRetries` (default 5).

- A 429 waits `Retry-After` (at least 1 s), else 5 s doubling per attempt up to 5 minutes, then raises the 429.
- A missing or blank token fails every call with `HUBSPOT_TOKEN_MISSING`. An absolute URL on another origin is refused (`HUBSPOT_FOREIGN_HOST`), so the bearer token never leaves for another host. A deadline raises `HUBSPOT_TIMEOUT`.
- A non-2xx answer raises a `HubspotError` with `status`, `response`, `details` and, for 401 and 403, `fatal: true`. The token never appears in an error or a log.

## Reading the record

The reader works on the raw property value, plain or compressed, with the same profile as the writer. An empty read usually means a different `objectType` or `property` than the writer used.

```ts
import {
  buildAuditJson,
  createFormatProfile,
  decodeAuditValue,
  parseAuditLog,
  readAuditLog,
  summarizeAuditLog,
} from "@tropicalhub/kit-audit/hubspot";

const profile = createFormatProfile();
// raw: the property value, from GET /crm/v3/objects/deals/<id>?properties=auditoria
const text = readAuditLog(raw, profile, { errorsOnly: true, last: 3, mergeSiblings: true });

const decoded = decodeAuditValue(raw, profile); // null when a compressed value is corrupt
if (decoded !== null) {
  const log = parseAuditLog(decoded, profile);
  const summary = summarizeAuditLog(log, profile, { slowMs: 1500 });
  const json = buildAuditJson(log, profile, { groupRepeats: true });
}
```

- `readAuditLog(raw, profile, filter)` returns text, or `null` for a corrupt compressed value. `selectAuditLog` returns the cut model instead. Filter (`ReadFilter`): `errorsOnly` (whole sessions that have an error, not just the error lines), `last`, `sessionId`, `mergeSiblings` (weaves `<id>` and `<id>-srv` by time with the marks `[tela]` and `[srv] `), `groupRepeats` (identical error lines of a session become one line ending in ` ×N (até HH:MM:SS)`; nothing is written back).
- `summarizeAuditLog(log, profile, { slowMs, sessionId })`: `sessions`, `durationSeconds`, `errors`, `warnings`, `lostEvents`, `omittedEvents`, `omittedSessions`, `slowRequests` (default threshold 2000 ms, slowest first), `failuresByRoute` and `perSession`.
- `buildAuditJson` returns `{ version: 1, timeZone, preamble, items }`, where each item is a session (with `lines`, each `{ date, time, origin, kind, label, text, count?, last? }`) or an omission marker.
- `searchAuditObjects(request, profile, options)` needs `objectType`, `property` and `limit`. Optional: `sinceMs`, `modifiedProperty` (default `hs_lastmodifieddate`), `ids` (at most 100), `errorsOnly`, `telemetryOnly`, `onRecord` (receives `{ objectId, text, modifiedAt }` of each kept object), `maxPages` (default 50) and `timeoutMs`. It pages 100 objects at a time and returns `{ objects, scanned, unreadable, truncated }`, where each object is `{ objectId, sessions, errorSessions, errors, modifiedAt }`: counts only, never event text. `sinceMs` filters by the object's last modification time, not by when the error happened.
- `readSessionTelemetry(value, profile?)` returns, per session that has telemetry, `{ sessionId, startedAt, version, device?, bench?, benchRuns, load?, health }`, already parsed. It never throws and gives an empty list for a corrupt value.

## Testing

The appender needs only a `request` function, so tests need no network. The client also takes `fetch`, `sleep` and `now`.

```ts
import { createHubspotAuditAppender, type HubspotRequest } from "@tropicalhub/kit-audit/hubspot";

let stored = "";
const request: HubspotRequest = async (method, _path, data) => {
  if (method === "get") return { properties: { audit_log: stored } };
  stored = (data as { properties: { audit_log: string } }).properties.audit_log;
  return {};
};
const now = Date.UTC(2026, 11, 1, 15);
const appender = createHubspotAuditAppender({ request, property: "audit_log", now: () => now });
await appender.append("123", {
  sessionId: "sess-abc123",
  userId: "7",
  version: "1.0.0",
  events: [{ n: 1, at: now, kind: "info", text: "opened" }],
});
// stored now holds "Registro de auditoria (formato 2)" and one session header
```

- To fail a call with a given status, reject with an `Error` that has a numeric `status` property, as the client does: `Object.assign(new Error("not found"), { status: 404 })`. `statusCode`, `response.status` or a plain `Error` are not read and become 503. Assert with `readAuditLog(stored, profile, ...)`, not on raw text offsets.

# Operations

How to turn the audit on, measure it, limit it and turn it off in production, how to test an app that uses it, and the recipes that real integrations need. Every item is an option with a safe default.

## Privacy: what is on by default

- **Default redactor** (`createTextRedactor()`): e-mail, CPF, CNPJ (with check digits) and Brazilian phone numbers become `[e-mail]`, `[cpf]`, `[cnpj]` and `[telefone]` in all text, before it is cut to the length limit, so a value split by the limit cannot escape half redacted.
- `sanitizeText: false` turns it off. `sanitizeText: (text) => ...` replaces it (it does not add to it): compose with `createTextRedactor({ custom: [{ pattern, replacement }] })` to keep both. `createTextRedactor` also takes `email`, `cpf`, `cnpj`, `phone` (each `false` to skip) and `placeholders`. A function that throws drops the event: raw text never goes through.
- **Personal field by key:** `redactedFields` (option of the mutation auditor) and `redactFields` (per `itemUpdate` call) record only "preenchido" or "vazio" for those keys. `redactedScopes` does the same for whole scopes.
- **Request path:** only the path, never the query. Segments of 24 characters or more that look opaque (hex, UUID, base64url with a letter and a digit, JWT, known token prefixes) become `:opaque`; short numeric ids stay. Turn it off with `request: { maskOpaquePaths: false }`.
- **`ignorePaths`:** a path that carries personal data no pattern can recognize (for example `/clientes/<name>/historico`) is left out of the record. Pass regular expressions in `request: { ignorePaths: [/\/clientes\//] }` in `startBrowserAudit`, or in `createServerAudit({ request: { ignorePaths } })`. They are tested against the path without the query, before the mask.
- **Body:** never the value, only the names of the fields (up to 14), and only for writes. A successful read's body is not even decoded.
- **Clicks:** `clicks: { ignoreSelector, redactName }` leaves out controls and rewrites names that carry a person's name. Without it every named control is recorded by its accessible name.
- Never put a password, a token, a body or a query in the text of `record(kind, text)`: that text is yours, and so is what it carries.

## Extra capture (browser, all opt-in)

| Option                          | What it records                                                                                       |
| ------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `request: { slowRequestMs }`    | A call that succeeded but took at least this long becomes a `warn` with method, path and time.        |
| `request: { slowReadMs }`       | A read slower than this becomes a line even without failure. Default 4000 ms.                         |
| `captures: { resources: true }` | Scripts (`error`), images and styles (`warn`) that failed to load. Path only, never the query.        |
| `captures: { longTaskMs: 200 }` | A main-thread task at least this long becomes a `warn` (`true` means 200 ms; at most 50 per session). |
| `audit.span(label, fn)`         | Start, end and duration of `fn`, sync or async. The result or error reaches the caller untouched.     |
| `auditedFallback(name, fn)`     | From `/solid`: a fallback for `ErrorBoundary` that records an `error` with the component name.        |

`captures: { fetch, xhr, navigation }` default to `true`; pass `false` to switch one off.

## Sampling and the on/off switch

- `sampleRate` (0 to 1) is decided once per session from `sampleSeed` (default: the session id), so it is deterministic. The browser and the server use the same session id, so with the same rate a session is kept or dropped on both sides. A dropped session installs no capture, records nothing and sends nothing. The server has no `sampleSeed`: if the browser overrides it, the two sides stop agreeing.
- `enabled: () => boolean` is asked before every send. `false` pauses delivery: what is already buffered stays (up to the buffer limit) and goes out when the function returns `true` again. A function that throws counts as `true`. Use it with a remote feature flag, no deploy needed. If the page closes while paused, what did not leave is lost.

## Local debugging

```ts
import { createConsoleTransport } from "@tropicalhub/kit-audit";
import { startBrowserAudit } from "@tropicalhub/kit-audit/browser";

startBrowserAudit({
  userId: () => "dev",
  version: "0.0.0",
  transport: createConsoleTransport(),
});
```

It prints `[audit <session> #<n> <hh:mm:ss UTC> <kind>] text` (already redacted) and sends nothing. A resent batch does not repeat a line. The clock is UTC, unlike the stored record.

## Server (`/node`)

- `maxNewSessionsPerMinute` (default 120, `Infinity` turns it off): the `X-Audit-Session` header is declared by the client, so anyone can invent ids. Above the limit the request goes through unaudited. It is a fixed one-minute window, a session already known is never limited, and only authorized sessions use a slot.
- `authorizeSession(sessionId, request) => boolean` runs before a recorder is created for a new session. This is where to tie a session to a signed-in user. `false` or a throw skips the session.
- `maxSessions` (default 500) and `idleMs` (default 5 minutes) keep memory bounded.

## Alerts for pruning and the size limit (HubSpot)

The record has a size limit, and the appender prunes old sessions when it reaches it. `onPrune` (a prune happened) and `onNearLimit` (above 80% of the budget) only observe: they never change what is written, and errors inside them are swallowed.

```ts
import { createHubspotAuditAppender } from "@tropicalhub/kit-audit/hubspot";

const appender = createHubspotAuditAppender({
  request: hubspotRequest,
  onPrune: ({ objectId, sessionId, size, budget, compressed }) => {
    alerts.warn("audit.pruned", { objectId, sessionId, size, budget, compressed });
  },
  onNearLimit: ({ objectId, ratio }) => {
    metrics.gauge("audit.record.fill_ratio", ratio, { objectId });
  },
});
```

`alerts` and `metrics` are what the service already uses. A good rule: alert when `onPrune` fires more than once an hour for the same object, and chart `fill_ratio`. Send ids and numbers, never event text. Record format and pruning order: `th-audit guide hubspot`.

## Reading a problem

With the HubSpot destination, from the terminal and read only (full reference: `th-audit guide cli`):

```sh
th-audit search --since 24h --errors        # which objects had errors
th-audit read 123456 --errors               # the sessions that have them, browser and server woven
th-audit summary 123456 --slow-ms 3000      # numbers: errors, slow calls, failing routes, lost events
```

"N eventos não chegaram" in a record means the screen dropped events, a batch was lost, two processes raced on one object, or pruning cut lines.

## Recipes

### Authentication that renews: `headers` and `url` as functions

`createHttpTransport` evaluates `headers` and `url` at every send, so a token that renews never goes stale.

```ts
import { createHttpTransport } from "@tropicalhub/kit-audit/browser";

const transport = createHttpTransport({
  url: () => `/api/audit/${objectId}?st=${beaconToken()}`, // sync: used by the beacon and by fetch
  headers: async () => ({ Authorization: `Bearer ${await getFreshToken()}` }),
});
```

`sendBeacon` and the keepalive `fetch` sent when the page closes cannot carry headers, so a header-based credential does not reach that last batch. Put a single-use token in the query of a sync `url` instead. An async `url` makes the beacon give up and the keepalive `fetch` takes over. If either function throws or rejects, the send becomes "try again later" and nothing reaches the screen. The `Authorization` value and the query never enter the record. The closing batch is sent as `text/plain`: the route must read the body as text.

### API on another origin: correlation, server times and probe

When the screen at `https://app.example.com` calls an API at `https://api.example.com`, the browser lets through only what the API allows. This is API configuration; the audit code does not change. On the screen, turn correlation on only for the API origin and allow the probe there:

```ts
const API_ORIGIN = "https://api.example.com";

startBrowserAudit({
  userId: () => user.id,
  version: "1.0.0",
  transport,
  ignoreUrl: (url) => url.includes("/api/audit"),
  correlation: { isOwnUrl: (url) => url.origin === API_ORIGIN },
  device: {
    groups: { correlation: true, probe: true },
    probe: { url: `${API_ORIGIN}/health`, allowedOrigins: [API_ORIGIN] },
  },
});
```

On the API (generic Express middleware):

```ts
const APP_ORIGIN = "https://app.example.com";

app.use((req, res, next) => {
  if (req.headers.origin === APP_ORIGIN) {
    res.setHeader("Access-Control-Allow-Origin", APP_ORIGIN);
    res.setHeader("Vary", "Origin");
    res.setHeader(
      "Access-Control-Allow-Headers",
      "Content-Type, Authorization, X-Request-Id, X-Audit-Session",
    );
    res.setHeader("Access-Control-Allow-Methods", "GET, HEAD, POST, PUT, PATCH, DELETE");
    res.setHeader("Access-Control-Expose-Headers", "Server-Timing, X-Request-Id");
    res.setHeader("Timing-Allow-Origin", APP_ORIGIN);
  }
  if (req.method === "OPTIONS") return res.sendStatus(204);
  next();
});
```

- Without `X-Request-Id` and `X-Audit-Session` (or the names set in `correlation`) in `Access-Control-Allow-Headers`, the preflight fails and the application's own call is blocked. Allow them before turning `correlation` on.
- `Server-Timing` (time spent on the server) and `X-Request-Id` (echo the id received, so both sides talk about the same request) must be exposed.
- Without `Timing-Allow-Origin` the browser hides the network breakdown (DNS, connection, wait) and the correlation falls back to the total time.
- The probe is a `GET` or `HEAD` without credentials: the route must answer without a cookie and with `Access-Control-Allow-Origin`. An origin outside `allowedOrigins`, or outside https (except localhost), is refused and the probe does not run.
- Use the exact origin of the screen, never `*`.

### Items with another field name: `lineFields`

The line auditor reads the item code from `code`. If your format uses another name, configure it instead of copying the object. In Solid it goes under `mutations`; the auditor itself takes `lineFields` directly.

```ts
createAudit({
  // ...
  mutations: { lineFields: { code: "sku" } },
});
```

`description`, `quantity` and `price` are accepted for future use; only `code` is written today.

### Old values of `linesRemoved`

The second argument of the mutation auditor's `linesRemoved` is `"removed"` or `"deleted"`. The old Portuguese values `"removida"`, `"excluida"` and `"excluída"` still work as a deprecated alias and print a warning (outside production only, once per value). Switch to the new ones.

### Reading history written with another format

Whoever already has records with another compression prefix or title passes the profile, and the reader keeps decoding the old history.

```ts
import { createFormatProfile } from "@tropicalhub/kit-audit/hubspot";

const profile = createFormatProfile({
  compressedPrefix: "legacy-gzip-v1:", // what the old writer stored
  readPrefixes: ["th-gzip-v1:"], // prefixes still accepted on read
  title: "Registro de auditoria",
});
```

In the CLI, with no flags: `th-audit init --config` writes a commented `th-audit.config.json` (or use a `"th-audit"` field in `package.json`):

```json
{
  "compressedPrefix": "legacy-gzip-v1:",
  "readPrefixes": ["th-gzip-v1:"],
  "property": "audit_log"
}
```

Precedence: flag, then file, then defaults. Without the old prefix in `readPrefixes`, a compressed record reads as plain text and the next write replaces the history.

### Personal data and `userId`: a project decision

The defaults are the safest: personal data only as "preenchido" or "vazio", and a `userId` declared by the screen and not verified. A project may decide otherwise, and `th-audit init` keeps that decision in a section it never overwrites.

- **Free text in clear** (`sanitizeText: false`): the record then holds what the person typed. This is a LGPD risk: it may include a name, e-mail, phone or document. Only with a legal basis, a privacy notice, a retention period and restricted access to the record. Passwords, tokens, bodies and queries still never go in.
- **Verified `userId`:** derive the id from the signed-in session on the server and write it into the batch before storing, instead of trusting what the screen declares.

## Testing an app that uses the audit

To assert "this action produced this line" without a network or real timers, use the test helpers: they run a real audit over an in-memory transport and a fake clock. Import them in tests only, never in app code.

- Solid: `createTestAudit` from `@tropicalhub/kit-audit/solid/testing` returns an `AuditProvider` to wrap the screen; `useAudit()` works below it.
- Any other framework: `createTestAudit` from `@tropicalhub/kit-audit/browser/testing`. In React, pass `start: () => test.audit` to the real `AuditProvider`.

```tsx
import { createTestAudit } from "@tropicalhub/kit-audit/solid/testing";

const test = createTestAudit();
render(() => (
  <test.AuditProvider>
    <Screen />
  </test.AuditProvider>
));
// ...the user clicks Save...
await test.flush();
expect(test.findByKind("click").map((record) => record.text)).toContain("Salvar");
expect(test.sessions()).toHaveLength(1);
test.clear(); // forgets what was delivered; the session keeps recording
```

- Only delivered events show up: call `await test.flush()` before reading, or `await test.clock.advance(12_000)` (the normal flush interval).
- The reader gives `records`, `sessions()`, `lines()`, `last(kind?)`, `findByKind(kind)`, `clear()`, `flush()`, `transport` and `clock`. `last()` skips the automatic session-opening line.
- Defaults: `userId` is `test-user`, `version` is `0.0.0-test`, and `fetch`, `xhr` and `navigation` capture are off. It needs a `window` (jsdom or happy-dom).
- To test the recorder or your own transport directly, `createFakeClock` and `createCollectingTransport` from `@tropicalhub/kit-audit/testing` are a deterministic clock (`advance(ms)`, `pendingTimers`) and a transport that stores batches (`respondWith(...)` scripts its answers).
- The `/hubspot` appender needs only a fake `request` function, and the CLI runs through `runCli` with a fake `fetch`; examples are in `th-audit guide hubspot` and `th-audit guide cli`.

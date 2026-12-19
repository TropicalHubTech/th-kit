# Browser

`@tropicalhub/kit-audit/browser` audits one browser session in any framework: clicks, JavaScript errors, navigation, `fetch` and XHR calls, the tab going to the background, and an HTTP transport that survives the page closing.

Use it for a web screen that must leave a trail of what the person did and what the server answered, and to deliver batches to a route that stores them (`/hubspot`, `/next`, `/file`, `/otel`). With React or Solid prefer `/react` or `/solid`, which only tie the lifecycle to this subpath. Never use it on a server (`/node`) and never call it during server rendering: start it inside a client-only effect.

## Start

```ts
import { createHttpTransport, startBrowserAudit } from "@tropicalhub/kit-audit/browser";

declare const currentUser: { id: string };

const audit = startBrowserAudit({
  userId: () => currentUser.id, // declared by the screen, never verified
  version: "1.0.0",
  subject: "order 123", // optional phrase on the opening line
  transport: createHttpTransport({ url: "/api/audit/123" }),
  ignoreUrl: (url) => url.includes("/api/audit"), // the audit must not audit itself
});

audit.record("info", "something only the screen knows");
const orders = await audit.span("load-orders", async () => [1, 2, 3]);
console.log(orders.length);
audit.stop(); // delivers what is left and removes every hook
```

`userId`, `version` and `transport` are required. The handle has `sessionId`, `recorder` (flush, finalize), `record(kind, text, at?)`, `span(label, fn)`, `device` and `stop()`. `stop()` is safe to call twice. `span` takes a sync or async function, returns what it returns, records a start line and an end line with the duration (`info`), or a failure line (`error`) with the error still reaching the caller. If the session is left out by `sampleRate`, nothing is installed or patched and `span` just runs the function.

Start once per session and stop on cleanup. Two live instances duplicate every capture (both patch `fetch` and XHR), which React Strict Mode's development double mount makes easy to hit. Reopening the screen opens another session; nothing earlier is erased. The server half of the same session is the sibling `<sessionId>-srv`, written by `/node` only when the browser sends the correlation headers.

## Options

| Option                                                | Default             | What it does                                                                                         |
| ----------------------------------------------------- | ------------------- | ---------------------------------------------------------------------------------------------------- |
| `userId`, `version`, `transport`                      | required            | Who the screen says it is, the app version, where batches go.                                        |
| `userName`                                            | omitted             | Function; send it only outside production, the destination may ignore it.                            |
| `sessionId`                                           | `sess-` + 14 chars  | Your own id when you need it up front. 6 to 60 characters of `A-Z a-z 0-9 _ -` if `/node` pairs it.  |
| `subject`                                             | none                | Phrase about what is open, written on the opening line.                                              |
| `ignoreUrl`                                           | nothing ignored     | URLs the captures skip. Always pass your audit route.                                                |
| `captures.fetch` / `xhr` / `navigation`               | `true`              | Switch each automatic capture.                                                                       |
| `captures.resources`                                  | `false`             | Failed script (`error`), image and stylesheet (`warn`), path only.                                   |
| `captures.longTaskMs`                                 | off                 | A main-thread task at or above it becomes a `warn`; `true` means 200 ms; at most 50 lines a session. |
| `clicks.ignoreSelector` / `redactName`                | every named control | Leave controls out, or rewrite a name before it is recorded.                                         |
| `request`                                             | defaults            | The options of `describeRequest` except `locale` (see `core.md`).                                    |
| `correlation`                                         | no headers          | `fetch` calls to your own API carry a session header and a request id.                               |
| `device`                                              | off                 | Opt-in device profile and health (see `device-health.md`).                                           |
| `readUiScale`                                         | not read            | Function reporting the UI scale on the opening line; read after the first paint.                     |
| `locale`, `browserLocale`                             | pt-BR               | Core sentences, and browser sentences (clicks, errors, navigation, spans, request lines).            |
| `sanitizeText`, `sampleRate`, `sampleSeed`, `enabled` | as in core          | Redaction, sampling, the kill switch. Use the same rate on the server.                               |
| `now`, `setTimer`, `clearTimer`                       | system              | Injectable timers.                                                                                   |

## What gets captured

| Capture            | Records                                                                                          |
| ------------------ | ------------------------------------------------------------------------------------------------ |
| Open               | One `open` line: subject, window size, scale if not 1, short browser and system label.           |
| Clicks             | The accessible name of the control, never field content.                                         |
| Errors             | Uncaught errors and unhandled rejections (message cut at 200 characters, `file.js:12`).          |
| Navigation         | Single-page route changes (`pushState`, `replaceState`, `popstate`): path only.                  |
| `fetch` and XHR    | Writes, failures and slow reads, as in `describeRequest`: method, path, status, time, body keys. |
| Tab and connection | Background and foreground, offline and online, leaving the page.                                 |

Clicks are taken in the capture phase, so a `stopPropagation` does not hide them. Only `button`, `a[href]`, `summary` and elements with the role `button`, `tab`, `menuitem`, `option`, `checkbox`, `switch`, `radio` or `combobox` count (`CLICKABLE_SELECTOR`). The name is `aria-label`, then `title`, then text, cut at 48 characters after redaction; `data-testid` is added in brackets (40 characters) and a disabled control says so. A control with no name and no test id is not recorded. `[data-audit-ignore]` is NOT automatic: pass `clicks.ignoreSelector: "[data-audit-ignore]"` yourself. A button, tab or option labelled with a person's name WOULD be recorded: rewrite it with `redactName` (return `""` to hide it). The same error text within 5 seconds is recorded once, and `ResizeObserver loop` notices are ignored. Navigation never records the query or hash.

```ts
import { createHttpTransport, startBrowserAudit } from "@tropicalhub/kit-audit/browser";

startBrowserAudit({
  userId: () => "u1",
  version: "1.0.0",
  transport: createHttpTransport({ url: "/api/audit" }),
  ignoreUrl: (url) => url.includes("/api/audit"),
  captures: { resources: true, longTaskMs: 300 },
  clicks: {
    ignoreSelector: "[data-audit-ignore]", // controls inside are never recorded
    redactName: (name) => (name.startsWith("Customer:") ? "Customer" : name),
  },
  request: {
    ignorePaths: [/\/customers\/[^/]+\/history/], // matched BEFORE masking
    slowRequestMs: 3000, // a successful but slow call becomes a warn
  },
});
```

## HTTP transport

`createHttpTransport` POSTs each batch as JSON with the plain global `fetch` taken from behind the capture (`uncapturedFetch`), never an app client with spinners. A custom `fetcher` or XHR is not exempt from the capture, which is another reason for `ignoreUrl`.

| Option          | Default            | What it does                                                                                   |
| --------------- | ------------------ | ---------------------------------------------------------------------------------------------- |
| `url`           | required           | A string, or a sync or async function evaluated on every send. An empty URL gives up for good. |
| `headers`       | none               | An object, or a sync or async function, on normal sends only.                                  |
| `fetcher`       | uncaptured `fetch` | Replace `fetch` (tests, custom clients).                                                       |
| `sendTimeoutMs` | 15000              | Abort a send after this many milliseconds.                                                     |

A function that throws or rejects makes the send retry later. The answer is read with `classifyHttpStatus` (see `core.md`). When the tab is closing the transport uses `sendBeacon` or a `keepalive` fetch with a `text/plain` body (the route must read the JSON whatever the content type). Neither can carry headers, so a token for that path travels in a SYNC `url` function, for example a single-use `?st=` query; an async `url` makes the beacon give up and the `keepalive` fetch take over without headers. `Authorization` and the query never reach the record. Authenticate the route: it is a write endpoint open to the internet, and the batch's `userId` is a claim.

```ts
import { createHttpTransport } from "@tropicalhub/kit-audit/browser";

declare function getFreshToken(): Promise<string>;
declare function beaconToken(): string;

export const transport = createHttpTransport({
  url: () => `/api/audit/123?st=${beaconToken()}`, // sync: valid for beacon and fetch
  headers: async () => ({ Authorization: `Bearer ${await getFreshToken()}` }),
});
```

## Correlating with the server

Give `correlation` a way to recognise your own API and the capture adds `X-Audit-Session` and `X-Request-Id` to those `fetch` calls only, never to third parties and never to XHR. `/node` reads them and records the server's answer under `<sessionId>-srv`; the request id is shown in the line only when correlation is on. `sessionHeader`, `requestHeader` and `createRequestId` rename or replace the defaults (`DEFAULT_SESSION_HEADER`, `DEFAULT_REQUEST_HEADER`).

`isOwnUrl` receives a `URL` object, not a string: compare `url.origin` or `url.pathname`. A string method such as `startsWith` throws inside the capture and the headers are silently NOT added.

```ts
import { createHttpTransport, startBrowserAudit } from "@tropicalhub/kit-audit/browser";

const API_ORIGIN = "https://api.example.com";

startBrowserAudit({
  userId: () => "u1",
  version: "1.0.0",
  transport: createHttpTransport({ url: `${API_ORIGIN}/audit` }),
  ignoreUrl: (url) => url.startsWith(`${API_ORIGIN}/audit`),
  correlation: { isOwnUrl: (url) => url.origin === API_ORIGIN },
});
```

### Page and API on different origins

The two headers make the browser send a CORS preflight, so the API must allow them BEFORE you turn `correlation` on, or the application's own calls are blocked. Nothing changes in the audit code; the API answers like this (plain Node `http`, adapt to your framework):

```ts
import type { IncomingMessage, ServerResponse } from "node:http";

const APP_ORIGIN = "https://app.example.com";

/** Returns true when the request was a preflight and is already answered. */
export function applyCors(request: IncomingMessage, response: ServerResponse): boolean {
  if (request.headers.origin === APP_ORIGIN) {
    response.setHeader("Access-Control-Allow-Origin", APP_ORIGIN);
    response.setHeader("Vary", "Origin");
    response.setHeader(
      "Access-Control-Allow-Headers",
      "Content-Type, Authorization, X-Request-Id, X-Audit-Session",
    );
    response.setHeader("Access-Control-Allow-Methods", "GET, HEAD, POST, PUT, PATCH, DELETE");
    response.setHeader("Access-Control-Expose-Headers", "Server-Timing, X-Request-Id");
    response.setHeader("Timing-Allow-Origin", APP_ORIGIN);
  }
  if (request.method === "OPTIONS") {
    response.statusCode = 204;
    response.end();
    return true;
  }
  return false;
}
```

- `Access-Control-Allow-Headers` lists the names you configured, `X-Request-Id` and `X-Audit-Session` by default.
- `Access-Control-Expose-Headers` carries `Server-Timing` (the server time) and `X-Request-Id` (the id echoed back; `/node` already sets it).
- `Timing-Allow-Origin` lets the browser show the network breakdown; without it the device module falls back to total time per call.
- Use the exact page origin, never `*`.

## Device profile and health

Opt-in, everything off, loaded as a separate module only when the `device` option is given. Groups, consent, the lines written and the privacy notice are in `device-health.md`. Update the destination so it accepts the kinds `device`, `bench` and `health` BEFORE a screen enables it.

```ts
import { createHttpTransport, startBrowserAudit } from "@tropicalhub/kit-audit/browser";

declare const consentBanner: { accepted: () => boolean };

const audit = startBrowserAudit({
  userId: () => "u1",
  version: "1.0.0",
  transport: createHttpTransport({ url: "/api/audit" }),
  device: {
    groups: { health: true, longTasks: true, responsiveness: true },
    consent: () => consentBanner.accepted(),
  },
});

audit.device.setConsent(false); // "withdraw consent" button: stops everything at once
```

## Language

`locale` changes the core sentences, `browserLocale` the browser ones, `device.locale` the device lines; changing one leaves the others in Portuguese. `BrowserLocale` extends `RequestLocale` with `clicked`, `jsError`, `unhandledRejection`, `noMessage`, `offline`, `online`, `backgrounded`, `foregrounded`, `leftScreen`, `navigated`, `resourceFailed`, `longTask`, `spanStarted`, `spanFinished`, `spanFailed`, `componentFailed`, `sessionOpened` and `unknownBrowser`. Spread `browserPtBR` and override what you translate; the English core locale is in `core.md`.

```ts
import {
  browserPtBR,
  createHttpTransport,
  startBrowserAudit,
  type BrowserLocale,
} from "@tropicalhub/kit-audit/browser";

const browserEn: BrowserLocale = {
  ...browserPtBR,
  clicked: (label, testId, disabled) =>
    `clicked "${label}"${testId ? ` [${testId}]` : ""}${disabled ? " (disabled)" : ""}`,
  leftScreen: "left the screen",
};

startBrowserAudit({
  userId: () => "u1",
  version: "1.0.0",
  transport: createHttpTransport({ url: "/api/audit" }),
  browserLocale: browserEn,
});
```

## Testing

`createTestAudit()` from `@tropicalhub/kit-audit/browser/testing` (never app code) starts a REAL audit over an in-memory transport and a fake clock; `fetch`, XHR and navigation capture are off unless you pass `captures`. It needs a `window` (jsdom or happy-dom). Only delivered lines appear, so `await test.flush()` before reading. Options are those of `startBrowserAudit` except `transport`, with `userId` as a string (default `test-user`) and `version` (default `0.0.0-test`). Readers: `records`, `sessions()`, `lines()`, `last(kind?)` (skips the automatic opening line), `findByKind(kind)`, `flush()`, `clear()`, plus `audit`, `transport` and `clock`. Expected sentences are pt-BR unless you pass `browserLocale`. Pass `start: () => test.audit` to the React `AuditProvider`.

```ts
// @vitest-environment jsdom
import { createTestAudit } from "@tropicalhub/kit-audit/browser/testing";
import { expect, it } from "vitest";

it("records the click on Save", async () => {
  document.body.innerHTML = "<button>Save</button>";
  const test = createTestAudit();
  document.querySelector("button")?.click();
  await test.flush();
  expect(test.findByKind("click").map((record) => record.text)).toContain('clicou em "Save"');
  test.audit.stop();
});
```

For `bun test`, register a DOM first: a `bunfig.toml` with `[test] preload = ["./test-setup.ts"]`, where `test-setup.ts` calls `GlobalRegistrator.register()` from `@happy-dom/global-registrator`.

## Pitfalls

- No `ignoreUrl` for the audit route: the audit records its own calls.
- `enabled()` pauses delivery, and leaving the page while paused loses what did not go out. It also gates device collection.
- Never put secrets, bodies or query strings in `record` text. Redaction is a safety net, not permission; `sanitizeText: false` is a project decision.
- After an upgrade the dev server may keep serving the old bundle (Vite caches in `node_modules/.vite`): a new option or function seems missing. Restart with `vite --force` or delete `node_modules/.vite`, and compare `AUDIT_VERSION` with the installed `package.json`.
- A failed script or stylesheet is `error` or `warn` only with `captures.resources`; a long task only with `captures.longTaskMs`.

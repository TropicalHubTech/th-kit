# Node

`@tropicalhub/kit-audit/node` records what a Node HTTP server answered for each browser session, as lines of a sibling session named `<browserSessionId>-srv`, so a reader can merge both timelines.

Needs nothing installed beyond the package. Works with Express, Connect, `node:http` and anything with the `(request, response, next)` shape. It stores nothing by itself: every session needs a transport (`/file`, `/hubspot`, `/otel` or your own). In Next.js App Router use `/next`, which wraps this subpath.

## How it works

1. The browser sends `X-Audit-Session: <sessionId>` and `X-Request-Id` on calls to your API. It does so only when its `correlation` option is set (`correlation: { isOwnUrl }`, where `isOwnUrl` receives a `URL`). Without it this subpath records nothing for that session. A request without a valid session header passes through untouched.
2. With a valid header the middleware opens a request context (`AsyncLocalStorage`), echoes the request id on the response and, when the response finishes, records one line.
3. What gets a line: writes (`POST`, `PATCH`, `PUT`, `DELETE`), failures (status 0, status 400 and above, or the connection closed early) and slow reads (4000 ms by default). Fast successful reads are not recorded.
4. A line has the method, the path without the query, the status, the duration, the names of the body fields (writes only, up to 14) and the request id. Never values, headers, cookies or the query.
5. Each server session keeps its recorder in memory until `idleMs` of silence or until `maxSessions` pushes it out; then it is finalized.

The session header must match `[A-Za-z0-9_-]{6,60}`; the request id header `[A-Za-z0-9_.-]{1,64}` (otherwise a new id is generated).

## Minimal use

```ts
import { createServer } from "node:http";
import { createNdjsonFileTransport } from "@tropicalhub/kit-audit/file";
import { createServerAudit } from "@tropicalhub/kit-audit/node";

const transport = createNdjsonFileTransport({ path: "./audit.ndjson" });

const serverAudit = createServerAudit({
  version: "1.0.0",
  resolveTransport: () => transport, // return null to skip a session
});
serverAudit.captureOutgoingFetch(); // optional

const server = createServer((request, response) => {
  // Express or Connect: app.use(serverAudit.middleware)
  serverAudit.middleware(request, response, () => {
    serverAudit.record("info", "Order accepted"); // lands in "<session>-srv"
    response.writeHead(201).end("ok");
  });
});

server.on("close", () => serverAudit.close());
```

`createServerAudit` returns `{ middleware, record, captureOutgoingFetch, close, sessions }`. `sessions` is the live count of sessions in memory.

## Options

| Option                           | Default                           | What it does                                                                                              |
| -------------------------------- | --------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `version`, `resolveTransport`    | required                          | App version, and the transport per session. Returning `null` skips the request.                           |
| `resolveUserId(request)`         | empty                             | The `userId` of the record. Read once, when the session's recorder is created. Declared, never verified.  |
| `sessionHeader`, `requestHeader` | `x-audit-session`, `x-request-id` | Header names that tie the browser session to the server one.                                              |
| `authorizeSession(id, request)`  | accepts all                       | Asked once for each new session. `false` or a throw skips it. Tie sessions to a logged-in user here.      |
| `maxNewSessionsPerMinute`        | `120`                             | Cap on new sessions. `Infinity` turns it off. Unauthorized sessions do not use a slot.                    |
| `sampleRate`                     | `1`                               | Decided from the browser session id, so both ends keep or drop a session together.                        |
| `idleMs`, `maxSessions`          | 5 minutes, 500                    | When a session is finalized and released, and how many stay in memory (least recently used leaves first). |
| `request`                        | defaults                          | How calls are described, see below.                                                                       |
| `sanitizeText`                   | built-in redaction                | Redactor for every text. A function replaces the default; `false` turns it off.                           |
| `enabled`                        | always on                         | Remote switch asked before each send; `false` pauses delivery without losing events.                      |
| `createRequestId`                | short random id                   | Used when the client sent no valid request id.                                                            |
| `locale`, `requestLocale`        | pt-BR                             | Language of core sentences and of request lines. Changing one leaves the other in Portuguese.             |

`resolveTransport({ sessionId, request })` runs once per new session, after sampling, authorization and the rate limit. The transport it returns serves that whole session. Exports: `SERVER_SESSION_SUFFIX` (`"-srv"`), `DEFAULT_SESSION_HEADER`, `DEFAULT_REQUEST_HEADER` and `DEFAULT_MAX_NEW_SESSIONS_PER_MINUTE`.

### `request` (privacy and noise)

| Key               | Default | Meaning                                                                                                                   |
| ----------------- | ------- | ------------------------------------------------------------------------------------------------------------------------- |
| `ignorePaths`     | none    | `RegExp[]` matched on the path without the query, before opaque segments are masked. Calls that match are never recorded. |
| `readByPost`      | none    | `RegExp[]` for `POST`s that are really reads: not recorded as actions.                                                    |
| `slowRequestMs`   | off     | A call that did not fail but took at least this long becomes a `warn` (method, path, time).                               |
| `slowReadMs`      | 4000    | A read slower than this is recorded even without failure.                                                                 |
| `maxBodyKeys`     | 14      | Body field names listed per write.                                                                                        |
| `maskOpaquePaths` | `true`  | Path segments of 24 or more characters that look like hex, UUID, base64url, JWT or a known token prefix become `:opaque`. |

```ts
import { createServerAudit } from "@tropicalhub/kit-audit/node";
import { createStdoutTransport } from "@tropicalhub/kit-audit/file";

const transport = createStdoutTransport();

export const serverAudit = createServerAudit({
  version: "1.0.0",
  resolveTransport: () => transport,
  request: {
    ignorePaths: [/^\/health$/, /\/customers\/[^/]+\/history/],
    slowRequestMs: 2000,
    readByPost: [/\/search$/],
  },
});
```

`sanitizeText` is `((text: string) => string) | false`. A function you pass replaces the default (e-mail, CPF, CNPJ, Brazilian phone) instead of adding to it, so cover those patterns yourself. It also applies to the text you pass to `record`.

## Lock the session header down

The header is declared by the client: anyone can invent session ids. Tie new sessions to a login and keep the per-minute cap.

```ts
import { createNdjsonFileTransport } from "@tropicalhub/kit-audit/file";
import { createServerAudit, type AuditHttpRequest } from "@tropicalhub/kit-audit/node";

declare function sessionOwner(cookie: string | undefined): string | null;

const transport = createNdjsonFileTransport({ path: "./audit.ndjson" });
const cookieOf = (request: AuditHttpRequest) => {
  const cookie = request.headers["cookie"];
  return Array.isArray(cookie) ? cookie[0] : cookie;
};

export const serverAudit = createServerAudit({
  version: "1.0.0",
  resolveTransport: () => transport,
  authorizeSession: (_sessionId, request) => sessionOwner(cookieOf(request)) !== null,
  maxNewSessionsPerMinute: 60,
  resolveUserId: (request) => sessionOwner(cookieOf(request)) ?? "",
});
```

A `userId` derived on the server is stronger than the one the screen declares, but it is only as good as your session check. `resolveTransport` also receives the request, so it can route by tenant or record and return `null` to skip.

## Context and outgoing calls

- `serverAudit.record(kind, text)` writes a line to the current request's session. Outside a request it does nothing.
- `captureOutgoingFetch()` wraps the global `fetch` and returns a function that restores it. Inside a request context it records writes and failures of outgoing calls (path is `host/pathname`, no query). Call it once at boot and keep the restore function. Calls outside a request context are not captured.
- Work scheduled outside the middleware (a queue consumer, a timer) needs an explicit context to be attributed:

```ts
import {
  createServerAudit,
  currentAuditContext,
  runWithAuditContext,
} from "@tropicalhub/kit-audit/node";
import { createCollectingTransport } from "@tropicalhub/kit-audit/testing";

const serverAudit = createServerAudit({
  version: "1.0.0",
  resolveTransport: () => createCollectingTransport(),
});

runWithAuditContext({ sessionId: "sess-abc123", requestId: "req-1" }, () => {
  console.log(currentAuditContext()?.sessionId);
  serverAudit.record("info", "Report generated");
});
```

## Shutdown

`serverAudit.close()` is synchronous and returns `void`: it hands every buffered batch to the transport's `send` before returning, then releases every session. Call it on `SIGTERM` or server close. A process that dies without it loses up to the flush interval (12 seconds) of lines. `close()` does not return the pending writes, so with a transport that writes asynchronously (the file transport) keep the `send` promises and await them before exiting:

```ts
import { createNdjsonFileTransport } from "@tropicalhub/kit-audit/file";
import { createServerAudit } from "@tropicalhub/kit-audit/node";
import type { AuditTransport } from "@tropicalhub/kit-audit";

const fileTransport = createNdjsonFileTransport({ path: "./audit.ndjson" });
const inFlight = new Set<Promise<unknown>>();
const transport: AuditTransport = {
  send: (batch, options) => {
    const sending = Promise.resolve(fileTransport.send(batch, options));
    inFlight.add(sending);
    void sending.finally(() => inFlight.delete(sending));
    return sending;
  },
};

const serverAudit = createServerAudit({ version: "1.0.0", resolveTransport: () => transport });

process.on("SIGTERM", async () => {
  serverAudit.close();
  await Promise.allSettled(inFlight);
  process.exit(0);
});
```

## Guarantees and pitfalls

- It never throws and never delays a response; a transport error never reaches the client.
- Never record passwords, tokens, authorization headers, body values or queries: only method, path without query, field names and status. Text you pass to `record` is redacted only for e-mail, CPF, CNPJ and Brazilian phone.
- The session id and `userId` are claims. Never authorize anything from them. Personal data is only "preenchido" or "vazio".
- Use the same `sampleRate` on the browser and the server: sampling is decided from the browser session id, and different rates keep one side and drop the other.
- A released session restarts at `n = 1`. After `idleMs` of silence or eviction past `maxSessions`, a later request from the same browser session creates a new recorder whose order numbers start again. The HubSpot appender keeps only events with `n` above the sequence already stored for that session id, so those later lines can be dropped as duplicates. Raise `idleMs` above the longest pause of a browser session and size `maxSessions` for your concurrency.
- Keep the cap on public endpoints: hostile traffic is bounded by `maxNewSessionsPerMinute`.

No `-srv` line? Check in order: the browser has `correlation` set and `isOwnUrl` matches; CORS lets `X-Audit-Session` and `X-Request-Id` through (a cross-origin preflight); the header value matches the pattern above; `resolveTransport` did not return `null`; `authorizeSession` did not say no; the new-session cap was not hit; `sampleRate` kept the session; the request was not a fast successful read.

## Testing

The middleware needs plain objects. Use the collecting transport from `/testing` and a fake response whose `once` stores listeners, then call them to finish the response. The response needs `statusCode`, `setHeader(name, value)` and `once(event, listener)`; `headersSent` (true skips the request id echo) and `writableFinished` (false on `close` means the connection dropped, recorded as status 0) are optional. The request needs `headers` (lowercase names); `method` (default `GET`), `url`, `originalUrl` and `body` are optional. `next` is always called, so pass a function.

```ts
import { createCollectingTransport } from "@tropicalhub/kit-audit/testing";
import { createServerAudit } from "@tropicalhub/kit-audit/node";

export function recordedWrite() {
  const transport = createCollectingTransport();
  const serverAudit = createServerAudit({
    version: "0.0.0-test",
    resolveTransport: () => transport,
  });
  const listeners: Array<() => void> = [];
  serverAudit.middleware(
    {
      method: "POST",
      url: "/api/orders?draft=1",
      headers: { "x-audit-session": "sess-abc123" },
      body: { sku: "A-1", qty: 2 },
    },
    {
      statusCode: 201,
      setHeader: () => undefined,
      once: (_event, listener) => void listeners.push(listener),
    },
    () => undefined,
  );
  listeners.forEach((listener) => listener());
  serverAudit.close(); // hands the batch to the transport synchronously
  return transport.batches[0]; // sessionId "sess-abc123-srv"; the text has POST /api/orders, no "draft"
}
```

Inject `createFakeClock()` from `/testing` (`now`, `setTimer`, `clearTimer`) to control idle timers. A request without the header, or a fast successful `GET`, produces no batch: assert that too when you rely on it. Cover a write, a failure and an ignored read.

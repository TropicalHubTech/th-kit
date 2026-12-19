# Next.js

`@tropicalhub/kit-audit/next` is the Next.js App Router glue: a ready `POST` route for the browser's batches, a wrapper that records your route handlers, and an `instrumentation.ts` helper that builds the server audit.

It works on the standard Web `Request` and `Response` and imports nothing from `next` at run time, so it needs only the `next` you already have (an optional peer, `next` 14 or later). App Router only, not the Pages Router. It stores nothing itself: you inject a transport (`/file`, `/hubspot`, `/otel` or your own).

## Two entries

- `@tropicalhub/kit-audit/next`: `createAuditRouteHandler`, `withServerAudit`, `DEFAULT_MAX_BODY_CHARACTERS` and the types `AuditRouteHandlerOptions`, `AuditRouteRequest`. It has no Node-only imports, so edge routes can use it.
- `@tropicalhub/kit-audit/next/instrumentation`: `createAuditInstrumentation` and the types `AuditInstrumentation`, `AuditInstrumentationOptions`. It imports `/node`, so it is Node only. A route on the edge runtime must import only the main entry, or the edge build breaks.

The route receives the browser's own batches (the screen audit). `withServerAudit` and `createAuditInstrumentation` record what the server answered, through `/node`. Those server lines exist only for requests that carry the browser's session header, which the browser sends when its `correlation` option is set.

## Setup

The audit route:

```ts
// app/api/audit/route.ts
import { createNdjsonFileTransport } from "@tropicalhub/kit-audit/file";
import { createAuditRouteHandler } from "@tropicalhub/kit-audit/next";

export const POST = createAuditRouteHandler({
  transport: createNdjsonFileTransport({ path: "./audit.ndjson" }),
});
```

The file transport suits local runs and servers with a writable disk. Serverless file systems are ephemeral, so use a real destination there.

The browser, pointed at the route. Start it only in a client component effect (never during SSR) and stop it on cleanup:

```ts
import { createHttpTransport, startBrowserAudit } from "@tropicalhub/kit-audit/browser";

declare const currentUser: { id: string };

export const audit = startBrowserAudit({
  userId: () => currentUser.id,
  version: "1.0.0",
  transport: createHttpTransport({ url: "/api/audit" }),
  ignoreUrl: (url) => url.includes("/api/audit"), // the audit must not audit itself
  correlation: { isOwnUrl: (url) => url.origin === window.location.origin },
});
```

The server side, optional. Build the server audit once in a shared module, and let `instrumentation.ts` only re-export `register`:

```ts
// lib/audit.ts
import { createNdjsonFileTransport } from "@tropicalhub/kit-audit/file";
import { createAuditInstrumentation } from "@tropicalhub/kit-audit/next/instrumentation";

const transport = createNdjsonFileTransport({ path: "./audit.ndjson" });

export const instrumentation = createAuditInstrumentation({
  version: "1.0.0",
  resolveTransport: () => transport,
});
export const serverAudit = instrumentation.serverAudit;
```

```ts
// instrumentation.ts
import { instrumentation } from "./lib/audit";

export const register = instrumentation.register;
```

A route handler in the trail:

```ts
// app/api/orders/route.ts
import { withServerAudit } from "@tropicalhub/kit-audit/next";
import { serverAudit } from "../../../lib/audit";

export const POST = withServerAudit(serverAudit, async (request) => {
  const order = (await request.json()) as { items: unknown[] };
  serverAudit.record("info", `Order with ${order.items.length} items`);
  return Response.json({ ok: true }, { status: 201 });
});
```

## `createAuditRouteHandler(options)`

| Option              | Default  | What it does                                                                                         |
| ------------------- | -------- | ---------------------------------------------------------------------------------------------------- |
| `transport`         | required | A transport, or `(batch) => transport \| null`, sync or async, to choose one per batch.              |
| `maxBodyCharacters` | `524288` | Bodies longer than this (characters, not bytes) are refused with 413. `DEFAULT_MAX_BODY_CHARACTERS`. |

It reads the body with `request.text()` and parses it as JSON whatever the content type, because `sendBeacon` sends `text/plain`. Do not read the body in a wrapper before it. Only a well-formed batch is accepted: a non-empty `sessionId` and an `events` array whose items have a numeric `n`. The text of the events is not inspected. The function form of `transport` receives the batch only, never headers or cookies. `batch.userId` is declared by the browser: use it to route, never to authorize.

| Status | When                                                                                  | What the browser does                               |
| :----: | ------------------------------------------------------------------------------------- | --------------------------------------------------- |
| `200`  | The transport stored the batch.                                                       | Drops it from the buffer.                           |
| `400`  | The body is not a valid batch.                                                        | Refusal: the batch is dropped.                      |
| `404`  | The `transport` function returned `null`, or the destination said the target is gone. | Fatal: the recorder stops for good.                 |
| `413`  | The body is above `maxBodyCharacters`.                                                | Refusal.                                            |
| `422`  | The destination refused the batch for good.                                           | Refusal.                                            |
| `503`  | A temporary failure of the destination.                                               | Keeps the batch and retries later.                  |
| `500`  | Anything unexpected inside the handler, including a transport that throws.            | Refusal (the browser transport does not retry 500). |

Three refusals in a row also stop the browser recorder. Never answer 404 for a recoverable condition.

## `createAuditInstrumentation(options)`

Takes every `createServerAudit` option from `/node` (`version`, `resolveTransport`, `authorizeSession`, `maxNewSessionsPerMinute`, `sampleRate`, `resolveUserId`, `request`, `locale`...; see `node.md`) plus:

| Option                 | Default                    | What it does                                                                                |
| ---------------------- | -------------------------- | ------------------------------------------------------------------------------------------- |
| `captureOutgoingFetch` | `true`                     | Records outgoing `fetch` calls made inside a request.                                       |
| `runtime`              | `process.env.NEXT_RUNTIME` | Overridable for tests. Passing the key at all (even `undefined`) wins over the environment. |

It returns `{ serverAudit, register }`. `register` does something only on the Node runtime (a `NEXT_RUNTIME` other than `nodejs` makes it a no-op) and never stops the server from booting. Always set `authorizeSession`, keep `maxNewSessionsPerMinute` (invented session ids), and derive `resolveUserId` from your authenticated session.

## `withServerAudit(serverAudit, handler)`

Wraps a route handler `(request, context) => Response`. It records the request after the handler returns a `Response`, reading the status at that moment (so not the end of a stream). If the handler throws, it records 500 and rethrows. Code inside the handler can call `serverAudit.record(...)`. Requests without a valid session header pass through untouched, and fast successful reads produce no line. Lines go under the sibling `<sessionId>-srv` session.

## Pitfalls

- One instance, not two. `register` hooks `fetch` only for the instance it belongs to. A second `createServerAudit` in a route file gives a second, unrelated set of sessions and an unpatched outgoing `fetch`. Share the module. If hot reload or separate server bundles still show duplicated `-srv` sessions or unattributed outgoing calls, cache the instance on `globalThis` yourself (the library does not):

```ts
// lib/audit.ts
import { createNdjsonFileTransport } from "@tropicalhub/kit-audit/file";
import {
  createAuditInstrumentation,
  type AuditInstrumentation,
} from "@tropicalhub/kit-audit/next/instrumentation";

const key = Symbol.for("app.audit.instrumentation");
const store = globalThis as { [key]?: AuditInstrumentation };
const transport = createNdjsonFileTransport({ path: "./audit.ndjson" });

export const instrumentation: AuditInstrumentation = (store[key] ??= createAuditInstrumentation({
  version: "1.0.0",
  resolveTransport: () => transport,
}));
export const serverAudit = instrumentation.serverAudit;
```

- Protect the audit route like any write endpoint: it accepts batches from the internet and validates only the shape. Put authentication and rate limiting in front of it. `sendBeacon` (page exit) carries cookies but no custom headers, so authenticate with the session cookie, not an `Authorization` header, or the exit batch is rejected.

```ts
import { createNdjsonFileTransport } from "@tropicalhub/kit-audit/file";
import { createAuditRouteHandler } from "@tropicalhub/kit-audit/next";

declare function isSignedIn(request: Request): Promise<boolean>;

const handler = createAuditRouteHandler({
  transport: createNdjsonFileTransport({ path: "./audit.ndjson" }),
  maxBodyCharacters: 256 * 1024,
});

export async function POST(request: Request): Promise<Response> {
  if (!(await isSignedIn(request))) return new Response(null, { status: 401 });
  return handler(request);
}
```

- The session header and `userId` are claims. Use `authorizeSession` to tie a new session to a login.
- Privacy runs on both sides: only the method, the path without the query, the names of body fields and the status are recorded, never values, headers, cookies or tokens. Do not rely on one side only.
- Lines the library writes are in Brazilian Portuguese by default. `locale` and `requestLocale` (server options) change them; the browser has its own locales.
- Use the same `sampleRate` on the browser and the server.
- In development, if a new option seems missing, clear the bundler cache (`vite --force` for Vite-based setups).

## Testing

The handler takes a plain `Request`, so no Next runtime is needed. Use the collecting transport from `/testing`.

```ts
import { createCollectingTransport } from "@tropicalhub/kit-audit/testing";
import { createAuditRouteHandler } from "@tropicalhub/kit-audit/next";

export async function statuses(): Promise<number[]> {
  const transport = createCollectingTransport();
  const POST = createAuditRouteHandler({ transport, maxBodyCharacters: 1000 });
  const batch = {
    sessionId: "sess-abc123",
    sentAt: 1,
    openedAt: 1,
    userId: "user-42",
    version: "1.0.0",
    screen: "",
    events: [{ n: 1, at: 1, kind: "click", text: 'Clicked "Save"' }],
  };
  const send = (body: string) =>
    POST(new Request("http://localhost/api/audit", { method: "POST", body }));
  return [
    (await send(JSON.stringify(batch))).status, // 200, and transport.batches has one batch
    (await send("nope")).status, // 400
    (await send("x".repeat(2000))).status, // 413
  ];
}
```

For `createAuditInstrumentation`, pass `runtime: "nodejs"` (or `"edge"` to prove `register` does nothing) and a transport from `/testing`. `instrumentation.serverAudit` is a normal `/node` instance, so use the fake request and response of `node.md`.

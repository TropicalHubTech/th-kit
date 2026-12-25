/**
 * Helpers for Next.js App Router route handlers. Structural types only: this
 * package never imports `next`, it works with the standard Web `Request` and
 * `Response`.
 *
 * - `createAuditRouteHandler`: the route that receives the client's batch
 *   (`POST /api/audit`) and writes it through an injected transport.
 * - `withServerAudit`: wraps another route handler so its request is recorded
 *   by `@tropicalhub/kit-audit/node` under the sibling `-srv` session.
 *
 * Neither ever throws into the route: a bad body is a 400, a failing
 * transport is a status the client's recorder knows how to retry.
 */
import type { AuditBatch, AuditTransport } from "../core/index.ts";
import type { AuditHttpRequest, AuditHttpResponse, ServerAudit } from "../node/index.ts";

/** What the handler needs from a `Request` (its body as text, and its headers when it has them); the real one satisfies it. */
export type AuditRouteRequest = {
  text: () => Promise<string>;
  headers?: { get: (name: string) => string | null };
};

/** Options of `createAuditRouteHandler`. */
export type AuditRouteHandlerOptions = {
  /** Where the batch goes; a function can pick per batch, and `null` answers 404. Only the batch is passed on, never request headers or cookies. */
  transport:
    | AuditTransport
    | ((batch: AuditBatch) => AuditTransport | null | Promise<AuditTransport | null>);
  /** Bodies above this many characters are refused with 413. Default: 512 * 1024. */
  maxBodyCharacters?: number;
};

/** Default maximum body size accepted by the route handler, in characters. */
export const DEFAULT_MAX_BODY_CHARACTERS = 512 * 1024;

const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

/** A batch has a session, and events with an order number. Values are not inspected. */
function isAuditBatch(value: unknown): value is AuditBatch {
  if (typeof value !== "object" || value === null) return false;
  const batch = value as Partial<AuditBatch>;
  return (
    typeof batch.sessionId === "string" &&
    batch.sessionId !== "" &&
    Array.isArray(batch.events) &&
    batch.events.every(
      (event) =>
        typeof event === "object" &&
        event !== null &&
        typeof (event as { n?: unknown }).n === "number",
    )
  );
}

/**
 * Creates the route handler that receives the client's batch and writes it through the transport.
 * Reads the JSON from either content type (`sendBeacon` sends `text/plain`).
 *
 * @example
 * ```ts
 * // app/api/audit/route.ts
 * export const POST = createAuditRouteHandler({
 *   transport: myTransport,
 *   maxBodyCharacters: 256 * 1024
 * })
 * ```
 */
export function createAuditRouteHandler(
  options: AuditRouteHandlerOptions,
): (request: AuditRouteRequest) => Promise<Response> {
  const maxBody = options.maxBodyCharacters ?? DEFAULT_MAX_BODY_CHARACTERS;
  return async (request) => {
    try {
      // A character takes at most 3 bytes in UTF-8: a body declared bigger than that is refused before it is held in memory.
      if (Number(request.headers?.get("content-length") ?? 0) > maxBody * 3)
        return json(413, { error: "AUDIT_TOO_LARGE" });
      const text = await request.text();
      if (text.length > maxBody) return json(413, { error: "AUDIT_TOO_LARGE" });
      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = null;
      }
      if (!isAuditBatch(parsed)) {
        return json(400, { error: "AUDIT_INVALID_REQUEST" });
      }
      const transport =
        typeof options.transport === "function"
          ? await options.transport(parsed)
          : options.transport;
      if (!transport) return json(404, { error: "AUDIT_UNKNOWN_TARGET" });
      const result = await transport.send(parsed);
      if (result.ok) return json(200, { ok: true });
      // Retryable: the client keeps the batch and sends it again later.
      if (result.retry) return json(503, { error: "AUDIT_BUSY" });
      return json(result.fatal ? 404 : 422, { error: "AUDIT_REFUSED" });
    } catch {
      return json(500, { error: "AUDIT_NOT_SAVED" });
    }
  };
}

type RouteHandler<Context> = (request: Request, context: Context) => Response | Promise<Response>;

/** Adapts a Web `Request`/`Response` pair to what the Node middleware reads. */
function toHttpRequest(request: Request): AuditHttpRequest {
  const url = new URL(request.url);
  const headers: Record<string, string> = {};
  request.headers.forEach((value, name) => {
    headers[name.toLowerCase()] = value;
  });
  return {
    method: request.method,
    url: `${url.pathname}${url.search}`,
    headers,
  };
}

/**
 * Wraps a route handler. Records the request of `handler` (writes, failures, slow calls) under the
 * client's sibling session, and lets code inside it call `serverAudit.record`.
 * Requests without a valid session header pass through untouched.
 */
export function withServerAudit<Context = unknown>(
  serverAudit: Pick<ServerAudit, "middleware">,
  handler: RouteHandler<Context>,
): RouteHandler<Context> {
  return (request, context) =>
    new Promise<Response>((resolve, reject) => {
      const listeners: Array<() => void> = [];
      const response: AuditHttpResponse = {
        statusCode: 200,
        headersSent: true,
        writableFinished: true,
        setHeader: () => undefined,
        once: (_event, listener) => void listeners.push(listener),
      };
      const finish = (status: number) => {
        response.statusCode = status;
        for (const listener of listeners.splice(0)) listener();
      };
      let started = false;
      const run = () => {
        started = true;
        Promise.resolve()
          .then(() => handler(request, context))
          .then(
            (result) => {
              finish(result.status);
              resolve(result);
            },
            (error: unknown) => {
              finish(500);
              reject(error);
            },
          );
      };
      try {
        serverAudit.middleware(toHttpRequest(request), response, run);
      } catch {
        // Auditing never bothers the route.
      }
      if (!started) run();
    });
}

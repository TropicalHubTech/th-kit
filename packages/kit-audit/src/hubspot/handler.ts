/**
 * Framework-free handler of the audit route: `(objectId, body)` to
 * `{ status, json }`. Gluing it to Express (or anything else) is a few lines.
 */
import type { AuditAppendResult } from "./appender.ts";

/** What the handler answers: an HTTP `status` and the `json` body to send. */
export type AuditHandlerResponse = {
  /** HTTP status: 200 on success, 400 for a bad request, else the error status. */
  status: number;
  /** JSON body: `{ ok: true, ...result }` or `{ error, ... }`; never a raw upstream message. */
  json: unknown;
};

/** Handler of the audit route: takes the object id and the body, resolves with a response. */
export type AuditHandler = (objectId: unknown, body: unknown) => Promise<AuditHandlerResponse>;

const INVALID_REQUEST_MESSAGE = "dealId numérico, sessionId e events com n são obrigatórios";

/**
 * Creates the framework-free handler of the audit route on top of an appender.
 * `body` is an object, or the text of a JSON body (what `sendBeacon` sends as
 * `text/plain`); text that is not JSON counts as an empty body (400). Error
 * answers carry a code (and a fixed text when busy), never request bodies or raw upstream messages.
 */
export function createAuditHandler(appender: {
  append: (objectId: unknown, body: unknown) => Promise<AuditAppendResult>;
}): AuditHandler {
  return async (objectId, body) => {
    let parsed = body;
    if (typeof body === "string") {
      try {
        parsed = JSON.parse(body) as unknown;
      } catch {
        parsed = null;
      }
    }
    try {
      const result = await appender.append(objectId, parsed);
      return { status: 200, json: { ok: true, ...result } };
    } catch (error) {
      const failure = error as
        | {
            code?: string;
            status?: unknown;
            message?: string;
            upstreamStatus?: number;
          }
        | undefined;
      const status = Number(failure?.status) || 500;
      if (failure?.code === "AUDIT_INVALID_REQUEST") {
        return {
          status: 400,
          json: {
            error: "AUDIT_INVALID_REQUEST",
            message: INVALID_REQUEST_MESSAGE,
          },
        };
      }
      // `upstreamStatus`: what HubSpot answered, so the sender decides whether
      // to keep the batch and repeat (429, 503) or give up (404, 502).
      // Only our own AUDIT_BUSY text goes out; HubSpot's or an unexpected
      // error's raw message never reaches the client.
      return {
        status,
        json: {
          error: failure?.code ?? "AUDIT_NOT_SAVED",
          ...(failure?.code === "AUDIT_BUSY" ? { message: failure.message } : {}),
          ...(failure?.upstreamStatus ? { upstreamStatus: failure.upstreamStatus } : {}),
        },
      };
    }
  };
}

// Web routes for a RAG index: one authenticated endpoint with JSON actions `index`, `search` and `remove`. The scope comes
// from `authenticate`, never from the body. Mount it in `Bun.serve` or in a Next.js route handler.
import { RagError, type RagErrorCode } from "./errors.ts";
import type { RagIndex } from "./rag.ts";

export interface RagIdentity {
  /** Tenant, account or collection that the request may search and change. */
  scope: string;
}

export interface RagServerOptions {
  rag: RagIndex;
  authenticate: (request: Request) => RagIdentity | null | Promise<RagIdentity | null>;
  path?: string;
  maxBytes?: number;
  onError?: (error: unknown) => void;
}

export interface RagServer {
  readonly path: string;
  /** Null when the address is not this endpoint. */
  fetch(request: Request): Promise<Response | null>;
}

const DEFAULT_PATH = "/rag";
const DEFAULT_MAX_BYTES = 256 * 1024;
const STATUS: Record<RagErrorCode, number> = {
  configuration: 500,
  invalid_input: 422,
  auth: 401,
  timeout: 504,
  unavailable: 503,
  invalid_response: 502,
  dimension_mismatch: 422,
};

async function readText(request: Request, maxBytes: number): Promise<string | null> {
  const declared = Number(request.headers.get("content-length"));
  if (declared > maxBytes) return null;
  const reader = request.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export function createRagServer(options: RagServerOptions): RagServer {
  const path = `/${(options.path ?? DEFAULT_PATH).replace(/^\/+|\/+$/g, "")}`;
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  if (!Number.isInteger(maxBytes) || maxBytes < 1)
    throw new TypeError("createRagServer: maxBytes must be a whole number, 1 or more");
  const json = (body: unknown, status = 200): Response =>
    Response.json(body, { status, headers: { "cache-control": "no-store" } });
  const refuse = (status: number, code: string, detail?: string): Response =>
    json({ error: { code, ...(detail === undefined ? {} : { detail }) } }, status);

  return {
    path,
    async fetch(request) {
      const url = new URL(request.url);
      if (url.pathname !== path) return null;
      if (request.method !== "POST")
        return new Response(null, { status: 405, headers: { allow: "POST" } });
      let identity: RagIdentity | null;
      try {
        identity = await options.authenticate(request);
      } catch (error) {
        options.onError?.(error);
        return refuse(503, "unavailable");
      }
      if (!identity) return refuse(401, "unauthenticated");
      if (typeof identity.scope !== "string" || identity.scope.trim() === "")
        return refuse(500, "configuration", "authenticate returned an empty scope");
      if (request.headers.get("content-type")?.split(";")[0]?.trim() !== "application/json")
        return refuse(415, "invalid_input", "send application/json");
      const text = await readText(request, maxBytes);
      if (text === null) return refuse(413, "invalid_input", "body is too large");
      let body: unknown;
      try {
        body = JSON.parse(text);
      } catch {
        return refuse(400, "invalid_input", "invalid JSON");
      }
      if (!isRecord(body)) return refuse(422, "invalid_input", "body must be a JSON object");
      try {
        if (body.action === "index") {
          if (!Array.isArray(body.documents))
            return refuse(422, "invalid_input", "documents must be a list");
          const result = await options.rag.index(
            identity.scope,
            body.documents as Parameters<RagIndex["index"]>[1],
          );
          return json(result);
        }
        if (body.action === "search") {
          if (typeof body.query !== "string" || body.query.trim() === "")
            return refuse(422, "invalid_input", "query must not be empty");
          const matches = await options.rag.search(identity.scope, body.query, {
            ...(typeof body.limit === "number" ? { limit: body.limit } : {}),
            ...(typeof body.minScore === "number" ? { minScore: body.minScore } : {}),
          });
          return json({ matches });
        }
        if (body.action === "remove") {
          if (typeof body.documentId !== "string" || body.documentId.trim() === "")
            return refuse(422, "invalid_input", "documentId must not be empty");
          const removed = await options.rag.remove(identity.scope, body.documentId);
          return json({ removed });
        }
        return refuse(422, "invalid_input", 'action must be "index", "search" or "remove"');
      } catch (error) {
        if (error instanceof RagError) return refuse(STATUS[error.code], error.code, error.message);
        if (error instanceof TypeError) return refuse(422, "invalid_input", error.message);
        options.onError?.(error);
        return refuse(500, "unavailable");
      }
    },
  };
}

// Framework-free client for `createRagServer`: index documents, search a scope and remove a document over fetch. Headers
// (cookies or a bearer token) are the application's; the server resolves the scope from the authenticated request.
import type { RagDocument } from "./chunk.ts";
import type { RagIndexResult } from "./rag.ts";
import type { RagMatch } from "./store.ts";

export interface RagClientOptions {
  /** The RAG endpoint, e.g. `/rag` or `https://app.example.com/api/rag`. */
  url: string;
  headers?:
    | Record<string, string>
    | (() => Record<string, string> | Promise<Record<string, string>>);
  fetch?: typeof fetch;
}

export interface RagClient {
  index(
    documents: readonly RagDocument[],
    options?: { signal?: AbortSignal },
  ): Promise<RagIndexResult>;
  search(
    query: string,
    options?: { limit?: number; minScore?: number; signal?: AbortSignal },
  ): Promise<RagMatch[]>;
  remove(documentId: string, options?: { signal?: AbortSignal }): Promise<number>;
}

export class RagClientError extends Error {
  readonly code: string;
  readonly status?: number;
  constructor(code: string, message: string, status?: number) {
    super(message);
    this.name = "RagClientError";
    this.code = code;
    if (status !== undefined) this.status = status;
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

async function headersOf(headers: RagClientOptions["headers"]): Promise<Record<string, string>> {
  const value = typeof headers === "function" ? await headers() : headers;
  if (value === undefined) return {};
  if (!isRecord(value)) throw new TypeError("rag client: headers must be an object");
  const result: Record<string, string> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry !== "string")
      throw new TypeError(`rag client: header "${key}" must be a string`);
    result[key] = entry;
  }
  return result;
}

export function createRagClient(options: RagClientOptions): RagClient {
  let base: URL;
  try {
    base = new URL(options.url, "http://localhost");
  } catch {
    throw new RagClientError("configuration", `rag client: "${options.url}" is not a valid url`);
  }
  void base;
  const fetchImpl = options.fetch ?? fetch;
  const post = async (body: Record<string, unknown>, signal?: AbortSignal): Promise<unknown> => {
    const response = await fetchImpl(options.url, {
      method: "POST",
      headers: {
        ...(await headersOf(options.headers)),
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
      ...(signal ? { signal } : {}),
    });
    let payload: unknown = null;
    try {
      payload = await response.json();
    } catch {
      // A broken body keeps the HTTP status in the error.
    }
    if (!response.ok) {
      const error = isRecord(payload) && isRecord(payload.error) ? payload.error : {};
      throw new RagClientError(
        typeof error.code === "string" ? error.code : "unavailable",
        typeof error.detail === "string" ? error.detail : `RAG request failed (${response.status})`,
        response.status,
      );
    }
    return payload;
  };
  return {
    async index(documents, call = {}) {
      const payload = await post({ action: "index", documents }, call.signal);
      if (!isRecord(payload))
        throw new RagClientError("invalid_response", "invalid index response");
      return {
        documents: Number(payload.documents ?? 0),
        chunks: Number(payload.chunks ?? 0),
        embedded: Number(payload.embedded ?? 0),
        cached: Number(payload.cached ?? 0),
      };
    },
    async search(query, call = {}) {
      const payload = await post(
        {
          action: "search",
          query,
          ...(call.limit === undefined ? {} : { limit: call.limit }),
          ...(call.minScore === undefined ? {} : { minScore: call.minScore }),
        },
        call.signal,
      );
      if (!isRecord(payload) || !Array.isArray(payload.matches))
        throw new RagClientError("invalid_response", "invalid search response");
      return payload.matches as RagMatch[];
    },
    async remove(documentId, call = {}) {
      const payload = await post({ action: "remove", documentId }, call.signal);
      if (!isRecord(payload))
        throw new RagClientError("invalid_response", "invalid remove response");
      return Number(payload.removed ?? 0);
    },
  };
}

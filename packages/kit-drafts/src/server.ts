// The server side, for `Bun.serve` or anything that takes a Request: the routes of the drafts of the person who asks, and the
// repository they keep them in (`/postgres` for the real one, `createMemoryDraftRepository` for tests).
import {
  DEFAULT_DRAFT_PATH,
  type DraftErrorBody,
  DraftErrorCode,
  isDraftKey,
  MAX_DRAFT_BYTES,
  parsePutDraft,
} from "./protocol.ts";
import type { DraftRepository } from "./repository.ts";

export * from "./memory-repository.ts";
export * from "./repository.ts";

/** Who is asking, from the session. Only `id` is read: the drafts are kept by it. */
export interface DraftOwner {
  id: string;
}

export interface DraftRoutesOptions {
  /** Who is asking. Null refuses with 401. */
  authenticate: (request: Request) => DraftOwner | null | Promise<DraftOwner | null>;
  /** Where the routes live. Default `/drafts`. */
  path?: string;
  /** What one draft may weigh as JSON. Default 256 KiB. */
  maxBytes?: number;
  /**
   * Other sites allowed to call with the cookies of the person, e.g. `["https://app.example.com"]`. Without any, only pages of the
   * same address: a write asks for a JSON body, which no other site can send with the cookies of the person.
   */
  origins?: readonly string[];
  /** An unexpected failure; the caller only got `unavailable`. */
  onError?: (error: unknown) => void;
}

type Handler = (request: Request) => Promise<Response>;

export interface DraftRoutes {
  /** Give to `Bun.serve({ routes })`, next to your own. */
  routes: Record<string, Record<string, Handler>>;
  /** The same for a framework that gives you the request. Null when the address is not one of these. */
  fetch: (request: Request) => Promise<Response | null>;
}

/** The body as text, or null when it is over the cap: it stops reading at the cap and never holds more than that. */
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

export function createDraftRoutes(
  repository: DraftRepository,
  options: DraftRoutesOptions,
): DraftRoutes {
  const path = (options.path ?? DEFAULT_DRAFT_PATH).replace(/\/+$/, "");
  const maxBytes = options.maxBytes ?? MAX_DRAFT_BYTES;
  const origins = new Set(options.origins ?? []);
  for (const origin of origins)
    if (!URL.canParse(origin) || new URL(origin).origin !== origin)
      throw new TypeError(
        `createDraftRoutes: "${origin}" is not an origin. Write scheme, host and port only, e.g. https://app.example.com.`,
      );

  const json = (body: unknown, status = 200) =>
    Response.json(body, { status, headers: { "cache-control": "no-store" } });
  const refuse = (
    status: number,
    code: DraftErrorBody["error"]["code"],
    fields?: Record<string, string>,
  ) => json({ error: { code, ...(fields ? { fields } : {}) } } satisfies DraftErrorBody, status);
  // A key that is not one names nothing, the same as the key of another person.
  const notFound = () => refuse(404, DraftErrorCode.NotFound);

  function withOrigin(request: Request, response: Response): Response {
    const origin = request.headers.get("origin");
    if (origins.size > 0) response.headers.append("vary", "Origin");
    if (!origin || !origins.has(origin)) return response;
    response.headers.set("access-control-allow-origin", origin);
    response.headers.set("access-control-allow-credentials", "true");
    return response;
  }

  const keyOf = (request: Request): string | null => {
    const raw = new URL(request.url).pathname.slice(path.length + 1);
    try {
      const key = decodeURIComponent(raw);
      return isDraftKey(key) ? key : null;
    } catch {
      return null;
    }
  };

  /** Every route goes through here: who it is, and one way of refusing. */
  const route =
    (handler: (request: Request, ownerId: string) => Promise<Response>): Handler =>
    async (request) => {
      let response: Response;
      try {
        const owner = await options.authenticate(request);
        response = owner
          ? await handler(request, owner.id)
          : refuse(401, DraftErrorCode.Unauthenticated);
      } catch (error) {
        options.onError?.(error);
        response = refuse(503, DraftErrorCode.Unavailable);
      }
      return withOrigin(request, response);
    };

  const list = route(async (_request, ownerId) => json({ drafts: await repository.list(ownerId) }));
  const read = route(async (request, ownerId) => {
    const key = keyOf(request);
    const draft = key && (await repository.find(ownerId, key));
    return draft ? json({ draft }) : notFound();
  });
  const write = route(async (request, ownerId) => {
    const key = keyOf(request);
    if (!key) return notFound();
    if (request.headers.get("content-type")?.split(";")[0]?.trim() !== "application/json")
      return refuse(415, DraftErrorCode.InvalidValue);
    const text = await readText(request, maxBytes);
    if (text === null)
      return refuse(413, DraftErrorCode.InvalidValue, { values: DraftErrorCode.TooLong });
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      return refuse(400, DraftErrorCode.InvalidJson);
    }
    const input = parsePutDraft(body);
    if (!input.ok) return refuse(422, DraftErrorCode.InvalidValue, input.fields);
    return json({ draft: await repository.put(ownerId, key, input.value) });
  });
  const remove = route(async (request, ownerId) => {
    const key = keyOf(request);
    if (!key || !(await repository.remove(ownerId, key))) return notFound();
    return new Response(null, { status: 204, headers: { "cache-control": "no-store" } });
  });

  const preflight: Handler = async (request) => {
    const origin = request.headers.get("origin") ?? "";
    const allowed: Record<string, string> =
      request.headers.has("access-control-request-method") && origins.has(origin)
        ? {
            "access-control-allow-methods": "GET, PUT, DELETE, OPTIONS",
            "access-control-allow-headers":
              request.headers.get("access-control-request-headers") ?? "",
            "access-control-max-age": "7200",
          }
        : {};
    return withOrigin(request, new Response(null, { status: 204, headers: allowed }));
  };

  const routes: DraftRoutes["routes"] = {
    [path]: { OPTIONS: preflight, GET: list },
    [`${path}/:key`]: { OPTIONS: preflight, GET: read, PUT: write, DELETE: remove },
  };

  return {
    routes,
    async fetch(request) {
      const { pathname } = new URL(request.url);
      if (pathname !== path && !pathname.startsWith(`${path}/`)) return null;
      const rest = pathname.slice(path.length + 1);
      const handler =
        routes[rest === "" ? path : rest.includes("/") ? "" : `${path}/:key`]?.[request.method];
      return handler ? handler(request) : withOrigin(request, notFound());
    },
  };
}

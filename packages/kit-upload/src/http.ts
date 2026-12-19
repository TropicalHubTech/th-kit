// The HTTP side, for `Bun.serve` or anything that takes a Request: tus 1.0.0 (creation, creation-with-upload, expiration, checksum,
// termination), and the few routes of this kit around it.
import { UploadError } from "./errors.ts";
import {
  decodeMetadata,
  DEFAULT_UPLOAD_PATH,
  OFFSET_CONTENT_TYPE,
  TUS_VERSION,
  type UploadErrorBody,
  type UploadView,
} from "./protocol.ts";
import type { Uploader, Uploads } from "./uploads.ts";

const EXTENSIONS = "creation,creation-with-upload,expiration,checksum,termination";
const MAX_METADATA = 16_384;

export interface UploadRoutesOptions<Viewer extends Uploader = Uploader> {
  /** Who is sending, from the session. Null refuses. */
  authenticate: (request: Request) => Viewer | null | Promise<Viewer | null>;
  /** Where the routes live. Default `/uploads`. */
  path?: string;
  /**
   * Other sites allowed to send here with the cookies of the person, e.g. `["https://app.example.com"]`. Without any, only pages of
   * the same address: no other site can make a browser send the headers these routes ask for.
   */
  origins?: readonly string[];
  /** An unexpected failure; the caller only got `unavailable`. */
  onError?: (error: unknown) => void;
}

type Handler = (request: Request) => Promise<Response>;

export interface UploadRoutes {
  /** Give to `Bun.serve({ routes })`, next to your own. */
  routes: Record<string, Record<string, Handler>>;
  /** The same for a framework that gives you the request. Null when the address is not one of these. */
  fetch: (request: Request) => Promise<Response | null>;
}

const count = (value: string | null): number =>
  value && /^\d{1,16}$/.test(value) ? Number(value) : -1;

export function createUploadRoutes<Viewer extends Uploader>(
  uploads: Uploads,
  options: UploadRoutesOptions<Viewer>,
): UploadRoutes {
  const path = (options.path ?? DEFAULT_UPLOAD_PATH).replace(/\/+$/, "");
  const origins = new Set(options.origins ?? []);
  for (const origin of origins)
    if (!URL.canParse(origin) || new URL(origin).origin !== origin)
      throw new TypeError(
        `createUploadRoutes: "${origin}" is not an origin. Write scheme, host and port only, e.g. https://app.example.com.`,
      );

  const tusHeaders = (view?: UploadView): Record<string, string> => ({
    "tus-resumable": TUS_VERSION,
    "cache-control": "no-store",
    ...(view
      ? {
          "upload-offset": String(view.offset),
          "upload-length": String(view.size),
          "upload-expires": new Date(view.expiresAt).toUTCString(),
        }
      : {}),
  });
  const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
    Response.json(body, { status, headers: { "cache-control": "no-store", ...headers } });

  function refusal(error: unknown): Response {
    const known = error instanceof UploadError ? error : new UploadError("unavailable");
    if (known !== error) options.onError?.(error);
    const body: UploadErrorBody = { error: { ...known.details, code: known.code } };
    return json(body, known.status, { "tus-resumable": TUS_VERSION });
  }

  function withOrigin(request: Request, response: Response): Response {
    const origin = request.headers.get("origin");
    if (origins.size > 0) response.headers.append("vary", "Origin");
    if (!origin || !origins.has(origin)) return response;
    response.headers.set("access-control-allow-origin", origin);
    response.headers.set("access-control-allow-credentials", "true");
    response.headers.set(
      "access-control-expose-headers",
      "Location, Upload-Offset, Upload-Length, Upload-Expires, Upload-Metadata, Tus-Resumable, Tus-Version, Tus-Extension, Tus-Max-Size, Retry-After",
    );
    return response;
  }

  const requireTus = (request: Request) => {
    if (request.headers.get("tus-resumable") !== TUS_VERSION)
      throw new UploadError("invalid_request", { status: 412 });
  };
  const requireOffsetType = (request: Request) => {
    if (request.headers.get("content-type")?.split(";")[0]?.trim() !== OFFSET_CONTENT_TYPE)
      throw new UploadError("invalid_request", { status: 415 });
  };

  /** Every route goes through here: who it is, and one way of refusing. */
  const route =
    (handler: (request: Request, viewer: Viewer, id: string) => Promise<Response>): Handler =>
    async (request) => {
      let response: Response;
      try {
        const viewer = await options.authenticate(request);
        if (!viewer) throw new UploadError("unauthenticated");
        const [id = ""] = new URL(request.url).pathname.slice(path.length + 1).split("/");
        response = await handler(request, viewer, id);
      } catch (error) {
        response = refusal(error);
        if (response.status === 412) response.headers.set("tus-version", TUS_VERSION);
      }
      return withOrigin(request, response);
    };

  const bodyOf = (request: Request): ReadableStream<Uint8Array> | Uint8Array =>
    request.body ?? new Uint8Array();

  const write = async (request: Request, viewer: Viewer, id: string, offset: number) => {
    const checksum = request.headers.get("upload-checksum");
    return uploads.write(viewer, id, offset, bodyOf(request), checksum ? { checksum } : {});
  };

  const create = route(async (request, viewer) => {
    requireTus(request);
    const header = request.headers.get("upload-metadata") ?? "";
    const metadata = header.length > MAX_METADATA ? null : decodeMetadata(header);
    if (!metadata) throw new UploadError("invalid_request");
    let input: unknown;
    try {
      input = metadata.input === undefined ? undefined : JSON.parse(metadata.input);
    } catch {
      throw new UploadError("invalid_input");
    }
    let view = await uploads.create(viewer, {
      // `filename` and `filetype` are what the usual tus clients send.
      kind: metadata.kind ?? "",
      name: metadata.name ?? metadata.filename ?? "",
      size: count(request.headers.get("upload-length")),
      ...(metadata.id ? { id: metadata.id } : {}),
      ...((metadata.type ?? metadata.filetype) ? { type: metadata.type ?? metadata.filetype } : {}),
      input,
      metadata: header,
    });
    const hasBody = request.headers.get("content-type") !== null && request.body !== null;
    if (hasBody) {
      requireOffsetType(request);
      // Asked again after a lost answer, the first bytes may be there already.
      if (view.offset === 0 && view.status === "receiving" && !view.parts) {
        const { id } = view;
        view = await write(request, viewer, id, 0).catch(async (error: unknown) => {
          // Who did not choose the id never learns it: nobody could come back to this one.
          if (!metadata.id) await uploads.cancel(viewer, id).catch(() => undefined);
          throw error;
        });
      }
    } else if (view.size === 0 && view.status === "receiving" && !view.parts)
      view = await uploads.read(viewer, view.id);
    return json({ upload: view }, 201, { ...tusHeaders(view), location: `${path}/${view.id}` });
  });

  const head = route(async (request, viewer, id) => {
    requireTus(request);
    const { metadata, ...view } = await uploads.read(viewer, id);
    return new Response(null, {
      headers: { ...tusHeaders(view), ...(metadata ? { "upload-metadata": metadata } : {}) },
    });
  });

  const read = route(async (_request, viewer, id) => {
    const { metadata: _metadata, ...upload } = await uploads.read(viewer, id);
    return json({ upload });
  });

  const patch = route(async (request, viewer, id) => {
    requireTus(request);
    requireOffsetType(request);
    const offset = count(request.headers.get("upload-offset"));
    if (offset < 0) throw new UploadError("invalid_request");
    const view = await write(request, viewer, id, offset);
    return new Response(null, { status: 204, headers: tusHeaders(view) });
  });

  const cancel = route(async (request, viewer, id) => {
    requireTus(request);
    await uploads.cancel(viewer, id);
    return new Response(null, { status: 204, headers: tusHeaders() });
  });

  const parts = route(async (request, viewer, id) => {
    const query = new URL(request.url).searchParams;
    const from = count(query.get("from") ?? "1");
    return json(await uploads.sign(viewer, id, from, count(query.get("count") ?? "20")));
  });

  const complete = route(async (request, viewer, id) => {
    requireTus(request);
    return json({ upload: await uploads.complete(viewer, id) });
  });

  const describe: Handler = async (request) => {
    const origin = request.headers.get("origin") ?? "";
    const isPreflight = request.headers.has("access-control-request-method");
    const allowed: Record<string, string> =
      isPreflight && origins.has(origin)
        ? {
            "access-control-allow-methods": "POST, GET, HEAD, PATCH, DELETE, OPTIONS",
            // Also those of the application, such as the one that says who it is.
            "access-control-allow-headers":
              request.headers.get("access-control-request-headers") ?? "",
            "access-control-max-age": "7200",
          }
        : {};
    const headers = {
      "tus-resumable": TUS_VERSION,
      "tus-version": TUS_VERSION,
      "tus-extension": EXTENSIONS,
      "tus-checksum-algorithm": "sha1,sha256",
      "tus-max-size": String(uploads.maxBytes),
      ...allowed,
    };
    return withOrigin(request, new Response(null, { status: 204, headers }));
  };

  const one: Record<string, Handler> = {
    OPTIONS: describe,
    HEAD: head,
    GET: read,
    PATCH: patch,
    DELETE: cancel,
  };
  // For networks that only let GET and POST through.
  one.POST = (request) => {
    const method = request.headers.get("x-http-method-override")?.toUpperCase() ?? "";
    const handler = method === "POST" ? undefined : one[method];
    return handler
      ? handler(request)
      : Promise.resolve(withOrigin(request, refusal(new UploadError("invalid_request"))));
  };
  const routes: UploadRoutes["routes"] = {
    [path]: { OPTIONS: describe, POST: create },
    [`${path}/:id`]: one,
    [`${path}/:id/parts`]: { OPTIONS: describe, GET: parts },
    [`${path}/:id/completion`]: { OPTIONS: describe, POST: complete },
  };

  return {
    routes,
    async fetch(request) {
      const { pathname } = new URL(request.url);
      if (pathname !== path && !pathname.startsWith(`${path}/`)) return null;
      const [id, action, ...rest] = pathname.slice(path.length + 1).split("/");
      const key = [path, ...(id ? [":id"] : []), ...(action ? [action] : [])].join("/");
      const handler = rest.length === 0 ? routes[key]?.[request.method] : undefined;
      return handler ? handler(request) : refusal(new UploadError("not_found"));
    },
  };
}

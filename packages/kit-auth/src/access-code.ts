// The access code that stands in front of a whole test host on the internet, before any screen, the sign-in included. Everything
// is closed but what is declared open. It is a door for a place of tests, not a login: one code shared by a team says nothing about
// who came in, and it never belongs in production. What lets a browser through is a cookie signed with the secret and a key derived
// from the code, so a new code ends every pass at once and nothing is stored.
import {
  ACCESS_CODE_ERRORS,
  ACCESS_CODE_PAGE,
  ACCESS_CODE_PATH,
  type AccessCodeErrorBody,
  type AccessCodeErrorCode,
  safeReturnPath,
} from "./access-code-protocol.ts";
import { keyedHash, safeEqualHex } from "./crypto.ts";
import { isFiller } from "./declaration.ts";
import { AuthDeclarationError } from "./errors.ts";
import type { PeerSource } from "./http.ts";
import { createFailureLimiter } from "./limits.ts";
import { clientAddress, networkKeys } from "./network.ts";
import {
  isFromAllowedOrigin,
  json,
  readBody,
  readCookie,
  readOrigins,
  readTrustedProxyHops,
} from "./requests.ts";

export {
  ACCESS_CODE_ERRORS,
  ACCESS_CODE_PAGE,
  ACCESS_CODE_PATH,
  type AccessCodeError,
  type AccessCodeErrorBody,
  type AccessCodeErrorCode,
  safeReturnPath,
} from "./access-code-protocol.ts";

/** How long a browser stays past the code before it is asked again. */
export const ACCESS_CODE_VALID_DAYS = 7;
/** Wrong codes one network (IPv4 address or IPv6 `/64`) may type inside the window before it has to wait. */
export const MAX_WRONG_ACCESS_CODES = 8;
/** The same for an IPv6 `/48`, which one customer may hold whole. */
export const MAX_WRONG_ACCESS_CODES_PER_SITE = 32;
export const WRONG_ACCESS_CODE_WINDOW_MS = 15 * 60_000;
/**
 * The same for the whole process, inside its own short window. One site cannot reach it. Enough addresses together can keep the code
 * from being typed for as long as they go on; whoever already has a pass is never touched.
 */
export const MAX_WRONG_ACCESS_CODES_PER_HOST = 100;
export const WRONG_ACCESS_CODE_HOST_WINDOW_MS = 60_000;

/** How far apart the clocks of two processes, or of one before and after it is set, may be. */
const CLOCK_SLACK_MS = 5 * 60_000;

const MIN_CODE_LENGTH = 12;
const MAX_CODE_LENGTH = 200;
/** A code is short, so its bar for filler is far below the one of a secret: no random code of 12 characters falls under it. */
const MIN_CODE_BITS = 14;
const DAY_SECONDS = 86_400;
const PASS = /^(\d{1,12})\.([0-9a-f]{64})$/;
const HTTP_METHODS = new Set(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]);
/**
 * What another server behind this one could read as a different path: `//`, an encoded slash, backslash, dot, percent or null, and
 * `..;`. A path with any of these is never open by a prefix. Plain backslashes are already slashes in `request.url`.
 */
const AMBIGUOUS_PATH = /\/\/|%(?:00|25|2e|2f|5c)|\/\.\.?;/i;
const ANY_HOST = "http://host.invalid";

export interface AccessCodeOptions {
  /** What people type: 12 to 200 characters, from the environment. A new value ends every pass. */
  code: string;
  /** 32 or more random characters, outside the repository. It may be the one of `defineAuth`. */
  secret: string;
  /** Origins the code may be typed from, e.g. `["https://app.staging.example.com"]`. Only localhost may use http. */
  origins: readonly string[];
  /** How the visitor's address is found, as in `createAuthRoutes`: the limit on wrong codes counts it. */
  clientIp: { trustedProxyHops: number };
  /**
   * What passes without the code, besides reading the code page and sending the code. Closed by default, so list what that page
   * needs to be drawn and what programs call with credentials of their own. Every method passes, an upgrade included.
   */
  open?: {
    /** Exact paths, e.g. `"/api/health"`. */
    paths?: readonly string[];
    /** Whole folders, ending with `/`, e.g. `"/_next/static/"`. */
    prefixes?: readonly string[];
  };
  /** The page of yours that asks for the code (default `/access-code`). */
  page?: string;
  /** Where the code is sent (default `/auth/access-code`). */
  path?: string;
  /** Start of the cookie name (default `auth`): use it when two applications share a host. */
  cookiePrefix?: string;
  now?: () => Date;
}

export interface AccessCode {
  page: string;
  path: string;
  /** Spread into `Bun.serve({ routes })`: `POST { code }` gives this browser its pass. */
  routes: Record<string, { POST: (request: Request, server: PeerSource) => Promise<Response> }>;
  /** Whether this browser typed the code and its pass is still good. Give it to the quick sign-in as `accessGate`. */
  isUnlocked(request: Request): boolean;
  /**
   * For a handler that `protect` and `protectFetch` do not wrap: null when this browser typed the code, else the refusal (a page is
   * sent to the code page, everything else gets `401` `access_code_required`). Nothing in `open` passes here, whatever the path
   * reads as: only a wrapper knows which handler is running.
   */
  requirePass(request: Request): Response | null;
  /** The same route table behind the code. */
  protect<Routes extends object>(routes: Routes): Routes;
  /**
   * The `fetch` of `Bun.serve` behind the code, WebSocket upgrades included. Without it everything no route takes stays open. For
   * `fetch` only: used as a route, nothing in `open` passes it.
   */
  protectFetch<Server, Result>(
    fetch: (request: Request, server: Server) => Result,
  ): (request: Request, server: Server) => Result | Response;
}

function fail(problem: string): never {
  throw new AuthDeclarationError(`createAccessCode: ${problem}`);
}

/** A path written the way a browser sends it, so that comparing it with one means something. */
function readPath(name: string, path: string): string {
  if (typeof path !== "string" || !path.startsWith("/"))
    fail(`${name} "${path}" must start with "/".`);
  const { pathname } = new URL(`${ANY_HOST}${path}`);
  if (pathname !== path) fail(`${name} "${path}" is not a plain path: write "${pathname}".`);
  return path;
}

/** The address of a request; null when it cannot be read, which is closed. Bun gives a bare path when `Host` is not a host. */
function addressOf({ url }: Request): URL | null {
  const address = url.startsWith("/") ? `${ANY_HOST}${url}` : url;
  return URL.canParse(address) ? new URL(address) : null;
}

const decoded = (segment: string): string | null => {
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
};

/**
 * Whether the route `pattern` of `Bun.serve` takes `pathname` with the parameters its handler was given. Bun picks a route by the
 * path as sent, while `request.url` has dot segments and backslashes resolved: `/items/..` runs the handler of `/items/:id` and
 * reads as `/`.
 */
function isTakenBy(pattern: string, pathname: string, request: Request): boolean {
  const { params } = request as Request & { params?: Record<string, string> };
  const wanted = pattern.split("/");
  const given = pathname.split("/");
  const isRest = wanted.at(-1) === "*";
  if (isRest ? given.length < wanted.length : given.length !== wanted.length) return false;
  return wanted.every((segment, index) => {
    const value = given[index] ?? "";
    if (isRest && index === wanted.length - 1) return true;
    if (!segment.startsWith(":")) return segment === value;
    return value !== "" && decoded(value) === params?.[segment.slice(1)];
  });
}

/** Bun passes a missing file of the table on to `fetch`; from a handler it would be a 500. */
async function serveStatic(route: Response | Blob): Promise<Response> {
  // The body of a `Response` made from a file is that file, which has a name.
  const body = (route instanceof Response ? await route.clone().blob() : route) as Bun.BunFile;
  if (body.name && !(await body.exists())) return new Response(null, { status: 404 });
  return route instanceof Response ? route.clone() : new Response(route);
}

const redirect = (location: string): Response =>
  new Response(null, { status: 302, headers: { location, "cache-control": "no-store" } });

function refuse(code: AccessCodeErrorCode, retryAfterSeconds?: number): Response {
  const { status, message } = ACCESS_CODE_ERRORS[code];
  const error = {
    code,
    message,
    ...(retryAfterSeconds === undefined ? {} : { retryAfterSeconds }),
  };
  const response = json({ error } satisfies AccessCodeErrorBody, status);
  if (retryAfterSeconds !== undefined)
    response.headers.set("retry-after", String(retryAfterSeconds));
  return response;
}

/** Declares the access code. A declaration that would leave the door weak throws, with the fix in the message. */
export function createAccessCode(options: AccessCodeOptions): AccessCode {
  const code = typeof options.code === "string" ? options.code.trim() : "";
  if (code.length < MIN_CODE_LENGTH)
    fail(
      `code must have at least ${MIN_CODE_LENGTH} characters. Set the variable of the test host to a random one, e.g. \`openssl rand -base64 18\`.`,
    );
  if (code.length > MAX_CODE_LENGTH) fail(`code must have at most ${MAX_CODE_LENGTH} characters.`);
  if (isFiller(code, MIN_CODE_BITS))
    fail(
      "code looks like filler (one character or a short word repeated). Use a random one, e.g. `openssl rand -base64 18`.",
    );
  const { secret } = options;
  if (typeof secret !== "string" || secret.length < 32 || isFiller(secret))
    fail(
      "secret must be at least 32 random characters, not filler (for example `openssl rand -base64 32`).",
    );
  const { allowed, isSecure } = readOrigins("createAccessCode", options.origins);
  const trustedProxyHops = readTrustedProxyHops("createAccessCode", options.clientIp);

  const page = readPath("page", options.page ?? ACCESS_CODE_PAGE);
  const path = readPath("path", options.path ?? ACCESS_CODE_PATH);
  // Whoever has a pass is sent from the code page on, to `/` when there is nowhere else.
  if (page === "/") fail('page cannot be "/": give the code page a path of its own.');
  const openPaths = new Set((options.open?.paths ?? []).map((open) => readPath("open path", open)));
  const openPrefixes = (options.open?.prefixes ?? []).map((prefix) => {
    readPath("open prefix", prefix);
    if (prefix === "/") fail('open prefix "/" would open everything.');
    // Without it "/brand" would open "/brandx" too.
    if (!prefix.endsWith("/")) fail(`open prefix "${prefix}" must end with "/".`);
    return prefix;
  });
  const prefix = options.cookiePrefix ?? "auth";
  if (!/^[\w-]+$/.test(prefix)) fail(`cookiePrefix "${prefix}" must be a plain word.`);

  // `__Host-` pins a cookie to this exact host over HTTPS. The plain name exists only for http://localhost.
  const cookieName = `${isSecure ? "__Host-" : ""}${prefix}_access`;
  const attributes = `Path=/; HttpOnly; SameSite=Lax${isSecure ? "; Secure" : ""}`;
  const now = () => options.now?.().getTime() ?? Date.now();
  const key = keyedHash(secret, "access-code", code);
  const sign = (until: string) => keyedHash(key, "access-pass", until);
  const typedHash = (typed: string) => keyedHash(key, "access-typed", typed);
  const codeHash = typedHash(code);
  const limiterOf = (max: number, windowMs: number) => createFailureLimiter({ max, windowMs, now });
  const byNetwork = limiterOf(MAX_WRONG_ACCESS_CODES, WRONG_ACCESS_CODE_WINDOW_MS);
  const bySite = limiterOf(MAX_WRONG_ACCESS_CODES_PER_SITE, WRONG_ACCESS_CODE_WINDOW_MS);
  const byHost = limiterOf(MAX_WRONG_ACCESS_CODES_PER_HOST, WRONG_ACCESS_CODE_HOST_WINDOW_MS);
  const passSeconds = ACCESS_CODE_VALID_DAYS * DAY_SECONDS;

  const passCookie = () => {
    const until = String(Math.floor(now() / 1000) + passSeconds);
    return `${cookieName}=${until}.${sign(until)}; ${attributes}; Max-Age=${passSeconds}`;
  };

  const isUnlocked = (request: Request): boolean => {
    const [, until, signature] = PASS.exec(readCookie(request, cookieName) ?? "") ?? [];
    if (until === undefined || signature === undefined) return false;
    const left = Number(until) * 1000 - now();
    // Never good for longer than a pass made now would be: one signed while the clock was ahead ends too.
    return (
      left > 0 &&
      left <= passSeconds * 1000 + CLOCK_SLACK_MS &&
      safeEqualHex(signature, sign(until))
    );
  };

  const isDeclaredOpen = (pathname: string): boolean =>
    openPaths.has(pathname) ||
    (!AMBIGUOUS_PATH.test(pathname) && openPrefixes.some((open) => pathname.startsWith(open)));

  function isOpen(pathname: string, { method, headers }: Request): boolean {
    // The two paths the kit opens by itself are open for what they are for, and no more: the application behind could run an
    // action of its own for a `POST` on the page, or upgrade whatever asks.
    if (pathname === page || pathname === path) {
      const isItsMethod =
        pathname === page ? method === "GET" || method === "HEAD" : method === "POST";
      return isItsMethod && !headers.has("upgrade");
    }
    return isDeclaredOpen(pathname);
  }

  /** A navigation goes to the code page; anything else is refused. */
  function turnAway(request: Request): Response {
    const address = addressOf(request);
    // A navigation asks for HTML. A fetch, a program or a socket does not, and a redirect would only confuse it.
    const isPage =
      (request.method === "GET" || request.method === "HEAD") &&
      !request.headers.has("upgrade") &&
      (request.headers.get("accept") ?? "").includes("text/html");
    if (!address || !isPage) return refuse("access_code_required");
    const next = safeReturnPath(address.pathname + address.search, page);
    return redirect(next === "/" ? page : `${page}?next=${encodeURIComponent(next)}`);
  }

  const requirePass = (request: Request): Response | null =>
    isUnlocked(request) ? null : turnAway(request);

  /**
   * `pattern` is the route whose handler would run: it is open only for a path it takes. Without one this is `fetch`; a request
   * that came through a route carries `params`, and then nothing is open, since which route is not known.
   */
  function guard(request: Request, pattern?: string): Response | null {
    const address = addressOf(request);
    if (address) {
      const { pathname, searchParams } = address;
      const isRead = request.method === "GET" || request.method === "HEAD";
      // Past the code, its page has nothing left to ask.
      if (pathname === page && isRead && isUnlocked(request))
        return redirect(safeReturnPath(searchParams.get("next"), page));
      const isHandlerOfPath =
        pattern === undefined ? !("params" in request) : isTakenBy(pattern, pathname, request);
      if (isHandlerOfPath && isOpen(pathname, request)) return null;
    }
    return requirePass(request);
  }

  function behind(pattern: string, route: unknown): unknown {
    if (typeof route === "function")
      // `this` is the server for Bun, and handlers use it.
      return function (this: unknown, request: Request, server: unknown) {
        return guard(request, pattern) ?? route.call(this, request, server);
      };
    // `false` hands the request to `fetch`, which has its own wrapper; an `undefined` entry is none for Bun.
    if (route === false || route === undefined) return route;
    if (route instanceof Response || route instanceof Blob)
      return (request: Request) => guard(request, pattern) ?? serveStatic(route);
    const methods = Object.entries(route ?? {});
    if (methods.length > 0 && methods.every(([method]) => HTTP_METHODS.has(method)))
      return Object.fromEntries(
        methods.map(([method, handler]) => [method, behind(pattern, handler)]),
      );
    // Bun serves this one by itself (an HTML import, only to be read), with no handler to ask first.
    if (pattern === page || isDeclaredOpen(pattern)) return route;
    return fail(
      `route "${pattern}" cannot be put behind the code, Bun serves it by itself. Serve it from a handler, or declare it in open.`,
    );
  }

  async function enter(request: Request, server: PeerSource): Promise<Response> {
    if (!isFromAllowedOrigin(request, allowed)) return refuse("origin_not_allowed");
    const body = await readBody(request).catch(() => null);
    const typed = typeof body?.code === "string" ? body.code.trim() : "";
    if (!typed) return refuse("invalid_request");
    const { network, site } = networkKeys(
      clientAddress({
        forwardedFor: request.headers.get("x-forwarded-for"),
        peer: server.requestIP(request)?.address ?? "unknown",
        trustedProxyHops,
      }),
      64,
    );
    const counts = [
      [byNetwork, network],
      [bySite, site],
      [byHost, ""],
    ] as const;
    const longestWait = () => Math.max(...counts.map(([limiter, key]) => limiter.waitSeconds(key)));
    // Nothing is awaited from here on, so guesses sent at once are counted one after the other.
    let wait = longestWait();
    // Whoever has to wait is not told whether the code was right: otherwise waiting would not stop the guessing.
    if (wait === 0) {
      // Digests of the same length: the time says nothing about how much of the code was right.
      if (safeEqualHex(typedHash(typed), codeHash)) {
        // The site and the host keep theirs: somebody else's success says nothing about who was guessing there.
        byNetwork.clear(network);
        return json({ ok: true }, 200, [passCookie()]);
      }
      for (const [limiter, key] of counts) limiter.fail(key);
      wait = longestWait();
    }
    return wait > 0 ? refuse("rate_limited", wait) : refuse("wrong_access_code");
  }

  return {
    page,
    path,
    routes: { [path]: { POST: enter } },
    isUnlocked,
    requirePass,
    protect: <Routes extends object>(routes: Routes) =>
      Object.fromEntries(
        Object.entries(routes).map(([pattern, route]) => [pattern, behind(pattern, route)]),
      ) as Routes,
    protectFetch: (fetch) =>
      function (this: unknown, request, server) {
        return guard(request) ?? fetch.call(this, request, server);
      },
  };
}

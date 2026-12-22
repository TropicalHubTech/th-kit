// The Bun.serve adapter: routes, `__Host-` cookies, the Origin check and answers that never say anything technical.
import type { Auth, AuthSession, IssuedSession } from "./auth.ts";
import { AuthDeclarationError, AuthError } from "./errors.ts";
import { clientAddress } from "./network.ts";
import {
  AUTH_ERRORS,
  AUTH_PATHS,
  type CodeRequestView,
  type ErrorBody,
  type SessionView,
} from "./protocol.ts";
import type { AccountRef } from "./types.ts";

const MAX_BODY_BYTES = 16_384;
const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

export interface AuthRoutesOptions {
  /** Origins allowed to change state (your web application), e.g. `["https://app.example.com"]`. */
  origins: readonly string[];
  /**
   * How the visitor's address is found; the network limits count it. `0` when Bun is reached directly, `1` behind one reverse
   * proxy that appends to `x-forwarded-for` (and Bun must not be reachable around it), and so on.
   */
  clientIp: { trustedProxyHops: number };
  /** Mount point (default `/auth`). */
  basePath?: string;
  /**
   * `false` when signing in takes a second step of yours: `/code/verify`, `/password` and `/password/reset` each open a
   * session after one proof, so they are not mounted. Write your own with `route` and `signedIn`.
   */
  signInRoutes?: boolean;
  /** Start of the cookie names (default `auth`): use it when two applications share a host. */
  cookiePrefix?: string;
  /** An unexpected failure (the caller only got `unavailable`). Log it or send it to your error tracker. */
  onError?: (error: unknown) => void;
}

/** What a handler needs from the Bun server: the address of the connection. */
export interface PeerSource {
  requestIP(request: Request): { address: string } | null;
}

export type AuthHandler = (request: Request, server: PeerSource) => Promise<Response>;

/** What `route` hands to your own handler. */
export interface Visit {
  request: Request;
  /** The visitor's address, found the way the declared proxies say. */
  ip: string;
  /** The JSON body, refused when it is not a small object. */
  readBody(): Promise<Record<string, unknown>>;
  /** Pass both on to the engine: the browser that asked for a code, and the one that signed in before. */
  browserToken: string | null;
  knownBrowser: string | null;
}

export interface AuthRoutes<Account extends AccountRef = AccountRef> {
  /** Where they are mounted. */
  basePath: string;
  /** Give to `Bun.serve({ routes })`, next to your own. */
  routes: Record<string, { GET: AuthHandler } | { POST: AuthHandler }>;
  /** The signed-in account of a request (from the session cookie), for your own routes. */
  authenticate(request: Request): Promise<AuthSession<Account> | null>;
  /** Whether a state-changing request came from your application. Refuse it when not. */
  isAllowedOrigin(request: Request): boolean;
  /** A state-changing route of your own, with the Origin check and the error answers of these. */
  route(handler: (visit: Visit) => Promise<Response>): { POST: AuthHandler };
  /** The answer that signs the browser in: the session view and its cookies. */
  signedIn(issued: IssuedSession): Response;
}

function readOrigins(origins: readonly string[]): { allowed: Set<string>; isSecure: boolean } {
  if (!Array.isArray(origins) || origins.length === 0)
    throw new AuthDeclarationError(
      'createAuthRoutes: origins is empty. Pass the origin of your web application, e.g. ["https://app.example.com"].',
    );
  let isSecure = false;
  for (const origin of origins) {
    const url = URL.canParse(origin) ? new URL(origin) : null;
    if (!url || url.origin !== origin)
      throw new AuthDeclarationError(
        `createAuthRoutes: "${origin}" is not an origin. Write scheme, host and port only, e.g. https://app.example.com.`,
      );
    const isLocalHttp = url.protocol === "http:" && LOOPBACK.has(url.hostname);
    if (url.protocol !== "https:" && !isLocalHttp)
      throw new AuthDeclarationError(
        `createAuthRoutes: "${origin}" is not https. Session cookies are Secure; only localhost may use http.`,
      );
    if (!isLocalHttp) isSecure = true;
  }
  return { allowed: new Set(origins), isSecure };
}

function readCookie(request: Request, name: string): string | null {
  for (const part of (request.headers.get("cookie") ?? "").split(";")) {
    const separator = part.indexOf("=");
    if (separator > 0 && part.slice(0, separator).trim() === name)
      return part.slice(separator + 1).trim();
  }
  return null;
}

async function readBody(request: Request): Promise<Record<string, unknown>> {
  const refused = new AuthError("invalid_request");
  const reader = request.body?.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (reader) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) {
      await reader.cancel();
      throw refused;
    }
    chunks.push(value);
  }
  let body: unknown;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw refused;
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) throw refused;
  return body as Record<string, unknown>;
}

function json(body: unknown, status = 200, cookies: readonly string[] = []): Response {
  const headers = new Headers({ "content-type": "application/json", "cache-control": "no-store" });
  for (const cookie of cookies) headers.append("set-cookie", cookie);
  return new Response(JSON.stringify(body), { status, headers });
}

const viewOf = (session: Pick<IssuedSession, "account" | "expiresAt">): SessionView => ({
  account: { id: session.account.id, email: session.account.email },
  expiresAt: session.expiresAt.toISOString(),
});

export function createAuthRoutes<Account extends AccountRef = AccountRef>(
  auth: Auth<Account>,
  options: AuthRoutesOptions,
): AuthRoutes<Account> {
  const { allowed, isSecure } = readOrigins(options.origins);
  const trustedProxyHops = options.clientIp?.trustedProxyHops;
  if (
    trustedProxyHops === undefined ||
    !Number.isInteger(trustedProxyHops) ||
    trustedProxyHops < 0 ||
    trustedProxyHops > 10
  )
    throw new AuthDeclarationError(
      "createAuthRoutes: say how the visitor's address is found with clientIp: { trustedProxyHops }. 0 when Bun is reached directly, 1 behind one reverse proxy. Guessing wrong puts every visitor in one request limit, or lets them choose their own address.",
    );
  const basePath = options.basePath ?? "/auth";
  if (!/^(\/[\w-]+)+$/.test(basePath))
    throw new AuthDeclarationError(
      `createAuthRoutes: basePath "${basePath}" must look like "/auth", without a trailing slash.`,
    );
  const prefix = options.cookiePrefix ?? "auth";
  if (!/^[\w-]+$/.test(prefix))
    throw new AuthDeclarationError(
      `createAuthRoutes: cookiePrefix "${prefix}" must be a plain word.`,
    );

  // `__Host-` pins a cookie to this exact host over HTTPS. The plain name exists only for http://localhost development.
  const host = isSecure ? "__Host-" : "";
  const sessionCookie = `${host}${prefix}_session`;
  const browserCookie = `${host}${prefix}_browser`;
  const knownCookie = `${host}${prefix}_known`;
  const attributes = `Path=/; HttpOnly; SameSite=Lax${isSecure ? "; Secure" : ""}`;
  const issueSession = (issued: IssuedSession) =>
    `${sessionCookie}=${issued.token}; ${attributes}; Expires=${issued.expiresAt.toUTCString()}`;
  const clearSession = `${sessionCookie}=; ${attributes}; Max-Age=0`;

  const isAllowedOrigin = (request: Request): boolean => {
    // Fetch Metadata first, when the browser sends it: a request that came from another site, or that the person did not make from a
    // page (`none`), never changes state. `same-site` and `same-origin` go on to the exact Origin list below, which is what keeps
    // sibling hosts (test and production) apart and lets an application whose API sits on another origin of its own site work.
    // A client that does not send the header is judged by the Origin alone.
    const site = request.headers.get("sec-fetch-site");
    if (site === "cross-site" || site === "none") return false;
    const origin = request.headers.get("origin");
    return origin !== null && allowed.has(origin);
  };
  const tokenOf = (request: Request) => readCookie(request, sessionCookie);

  function failure(error: unknown, cookies: readonly string[] = []): Response {
    let known: AuthError;
    if (error instanceof AuthError) known = error;
    else {
      try {
        options.onError?.(error);
      } catch {
        // A failing reporter must not change the answer.
      }
      known = new AuthError("unavailable");
    }
    const response = json(
      { error: known.toView() } satisfies ErrorBody,
      AUTH_ERRORS[known.code].status,
      cookies,
    );
    if (known.retryAfterSeconds !== undefined)
      response.headers.set("retry-after", String(known.retryAfterSeconds));
    return response;
  }

  function get(handler: (request: Request) => Response | Promise<Response>): { GET: AuthHandler } {
    return {
      GET: async (request) => {
        try {
          return await handler(request);
        } catch (error) {
          return failure(error);
        }
      },
    };
  }

  /** Every state-changing route: the Origin check comes before anything is read or done. */
  function post(handler: (request: Request, ip: string) => Promise<Response>): {
    POST: AuthHandler;
  } {
    return {
      POST: async (request, server) => {
        try {
          if (!isAllowedOrigin(request)) throw new AuthError("origin_not_allowed");
          const ip = clientAddress({
            forwardedFor: request.headers.get("x-forwarded-for"),
            peer: server.requestIP(request)?.address ?? "unknown",
            trustedProxyHops,
          });
          return await handler(request, ip);
        } catch (error) {
          return failure(error);
        }
      },
    };
  }

  const rememberBrowser = ({ token, expiresAt }: IssuedSession["knownBrowser"]) =>
    `${knownCookie}=${token}; ${attributes}; Expires=${expiresAt.toUTCString()}`;
  const signedIn = (issued: IssuedSession) =>
    json(viewOf(issued), 200, [issueSession(issued), rememberBrowser(issued.knownBrowser)]);

  const codeRequest = (send: Auth["requestCode"]) =>
    post(async (request, ip) => {
      const body = await readBody(request);
      const { browserToken, expiresInMs } = await send({
        email: body.email as string,
        ip,
        browserToken: readCookie(request, browserCookie),
        knownBrowser: readCookie(request, knownCookie),
      });
      // The same answer, cookie included, for an address with an account and one without.
      const expiresInSeconds = Math.floor(expiresInMs / 1000);
      return json({ expiresInSeconds } satisfies CodeRequestView, 200, [
        `${browserCookie}=${browserToken}; ${attributes}; Max-Age=${expiresInSeconds}`,
      ]);
    });

  const hasSignInRoutes = options.signInRoutes !== false;
  const routes: AuthRoutes["routes"] = {};
  const mount = (path: string, route: AuthRoutes["routes"][string]) => {
    routes[`${basePath}${path}`] = route;
  };

  mount(
    AUTH_PATHS.methods,
    get(() => json(auth.methods)),
  );
  mount(
    AUTH_PATHS.session,
    get(async (request) => {
      const token = tokenOf(request);
      const session = await auth.authenticate(token);
      if (!session) return failure(new AuthError("unauthenticated"), token ? [clearSession] : []);
      return json(viewOf(session));
    }),
  );
  mount(
    AUTH_PATHS.signOut,
    post(async (request) => {
      await auth.signOut(tokenOf(request));
      return json({ ok: true }, 200, [clearSession]);
    }),
  );
  mount(
    AUTH_PATHS.signOutEverywhere,
    post(async (request) => {
      const session = await auth.authenticate(tokenOf(request));
      if (!session) throw new AuthError("unauthenticated");
      await auth.endAllSessions(session.account.id);
      return json({ ok: true }, 200, [clearSession]);
    }),
  );

  if (auth.methods.code) {
    mount(
      AUTH_PATHS.requestCode,
      codeRequest((input) => auth.requestCode(input)),
    );
    if (hasSignInRoutes) {
      mount(
        AUTH_PATHS.verifyCode,
        post(async (request, ip) => {
          const body = await readBody(request);
          return signedIn(
            await auth.verifyCode({
              email: body.email as string,
              code: body.code as string,
              browserToken: readCookie(request, browserCookie),
              ip,
              knownBrowser: readCookie(request, knownCookie),
            }),
          );
        }),
      );
    }
  }

  if (auth.methods.password) {
    if (hasSignInRoutes) {
      mount(
        AUTH_PATHS.signInWithPassword,
        post(async (request, ip) => {
          const body = await readBody(request);
          return signedIn(
            await auth.signInWithPassword({
              email: body.email as string,
              password: body.password as string,
              ip,
              knownBrowser: readCookie(request, knownCookie),
            }),
          );
        }),
      );
    }
    mount(
      AUTH_PATHS.setPassword,
      post(async (request, ip) => {
        const body = await readBody(request);
        return signedIn(
          await auth.setPassword({
            sessionToken: tokenOf(request) ?? "",
            ...(typeof body.currentPassword === "string"
              ? { currentPassword: body.currentPassword }
              : {}),
            newPassword: body.newPassword as string,
            ip,
          }),
        );
      }),
    );
    mount(
      AUTH_PATHS.requestPasswordReset,
      codeRequest((input) => auth.requestPasswordReset(input)),
    );
    if (hasSignInRoutes) {
      mount(
        AUTH_PATHS.resetPassword,
        post(async (request, ip) => {
          const body = await readBody(request);
          return signedIn(
            await auth.resetPassword({
              email: body.email as string,
              code: body.code as string,
              newPassword: body.newPassword as string,
              browserToken: readCookie(request, browserCookie),
              ip,
              knownBrowser: readCookie(request, knownCookie),
            }),
          );
        }),
      );
    }
  }

  return {
    basePath,
    routes,
    isAllowedOrigin,
    signedIn,
    route: (handler) =>
      post((request, ip) =>
        handler({
          request,
          ip,
          readBody: () => readBody(request),
          browserToken: readCookie(request, browserCookie),
          knownBrowser: readCookie(request, knownCookie),
        }),
      ),
    authenticate: (request) => auth.authenticate(tokenOf(request)),
  };
}

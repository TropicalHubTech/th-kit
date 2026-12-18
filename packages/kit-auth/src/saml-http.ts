// The Bun.serve routes of single sign-on: start, answer (ACS) and metadata, with the cookie that ties both ends to one browser.
import type { AuthHandler, PeerSource } from "./http.ts";
import type { Saml, SamlIdentity } from "./saml.ts";
import { AuthDeclarationError } from "./errors.ts";
import { SamlError, type SamlErrorCode } from "./saml-error.ts";

/** An answer with many group claims is still far below this. */
const MAX_BODY_BYTES = 262_144;
/** Longer than the provider takes to send back somebody it already knows. */
const TILE_SECONDS = 60;

export interface SamlRoutesOptions {
  /**
   * Finds (or creates) the account and opens its session. Answer the `Set-Cookie` values of the session; the browser then goes to
   * `identity.returnTo`. Throw `new SamlError("no_account")` when the person may not come in.
   */
  signIn(identity: SamlIdentity, request: Request): Promise<{ setCookies: readonly string[] }>;
  /** The page that tells the person it did not work, e.g. `(code) => "/login?sso=" + code`. It must not start a sign-in by itself. */
  failurePage(code: SamlErrorCode | "unavailable"): string;
  /**
   * Asked before each start and each answer; `false` refuses with `too_many`. Both are open to anybody and cost a row and a
   * signature check, so count them by network, generously: a whole office may share one address.
   */
  allow?: (request: Request, server: PeerSource) => boolean | Promise<boolean>;
  /** Every refusal and every unexpected failure, for your log. A `SamlError` carries no e-mail. */
  onError?: (error: unknown) => void;
  /** Start of the cookie name (default `auth`): use it when two applications share a host. */
  cookiePrefix?: string;
}

export interface SamlRoutes {
  /** Give to `Bun.serve({ routes })`: `/login?next=/path`, `/acs` and `/metadata`, next to the declared ACS. */
  routes: Record<string, { GET: AuthHandler } | { POST: AuthHandler }>;
  /** Where the sign-in button points. */
  loginPath: string;
}

async function readForm(request: Request): Promise<URLSearchParams> {
  const reader = request.body?.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (reader) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) {
      await reader.cancel();
      throw new SamlError("invalid_response", { cause: "the answer is too large" });
    }
    chunks.push(value);
  }
  return new URLSearchParams(Buffer.concat(chunks).toString("utf8"));
}

/** The routes of one identity provider, mounted beside `saml.acsUrl`. */
export function createSamlRoutes(saml: Saml, options: SamlRoutesOptions): SamlRoutes {
  const { pathname, protocol } = new URL(saml.acsUrl);
  const basePath = pathname.slice(0, -"/acs".length);
  const loginPath = `${basePath}/login`;
  const name = `${protocol === "https:" ? "__Host-" : ""}${options.cookiePrefix ?? "auth"}_saml`;
  // The answer is a POST from another site: only a SameSite=None cookie comes with it.
  const attributes = "Path=/; HttpOnly; Secure; SameSite=None";
  const tile = `${name}_tile`;
  const cookieOf = (request: Request, wanted: string) =>
    new Bun.CookieMap(request.headers.get("cookie") ?? "").get(wanted);

  if (new URL(options.failurePage("no_account"), saml.acsUrl).pathname === loginPath)
    throw new AuthDeclarationError(
      `createSamlRoutes: failurePage answers ${loginPath}, which starts a sign-in: a refused person would go round for ever. Use a page of yours.`,
    );

  // 303 turns the POST of the provider into a GET.
  const redirect = (location: string, cookies: readonly string[] = []): Response => {
    const headers = new Headers({ location, "cache-control": "no-store" });
    for (const cookie of cookies) headers.append("set-cookie", cookie);
    return new Response(null, { status: 303, headers });
  };
  const fail = (error: unknown): Response => {
    try {
      options.onError?.(error);
    } catch {
      // A failing reporter must not change the answer.
    }
    return redirect(options.failurePage(error instanceof SamlError ? error.code : "unavailable"));
  };

  const checkLimit = async (request: Request, server: PeerSource): Promise<void> => {
    if (options.allow && !(await options.allow(request, server))) throw new SamlError("too_many");
  };

  return {
    loginPath,
    routes: {
      [loginPath]: {
        GET: async (request, server) => {
          try {
            await checkLimit(request, server);
            const { url, browserToken, expiresInMs } = await saml.start({
              returnTo: new URL(request.url).searchParams.get("next"),
              browserToken: cookieOf(request, name),
            });
            const maxAge = Math.floor(expiresInMs / 1000);
            return redirect(url, [`${name}=${browserToken}; ${attributes}; Max-Age=${maxAge}`]);
          } catch (error) {
            return fail(error);
          }
        },
      },
      [pathname]: {
        POST: async (request, server) => {
          try {
            await checkLimit(request, server);
            const form = await readForm(request);
            const identity = await saml.finish({
              samlResponse: form.get("SAMLResponse"),
              browserToken: cookieOf(request, name),
            });
            const { setCookies } = await options.signIn(identity, request);
            return redirect(identity.returnTo, setCookies);
          } catch (error) {
            // Coming from the provider's own tile: start here, so the answer has a request to name. Once a minute, or a provider
            // that never names the request would send the browser round for ever.
            if (
              error instanceof SamlError &&
              error.code === "not_requested" &&
              !cookieOf(request, tile)
            )
              return redirect(loginPath, [`${tile}=1; ${attributes}; Max-Age=${TILE_SECONDS}`]);
            return fail(error);
          }
        },
      },
      [`${basePath}/metadata`]: {
        GET: async () =>
          new Response(saml.metadata(), {
            headers: { "content-type": "application/samlmetadata+xml" },
          }),
      },
    },
  };
}

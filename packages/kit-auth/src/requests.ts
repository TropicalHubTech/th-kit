// What the Bun.serve adapters of this package read from a request and check before acting. Server only, not an entry point.
import { AuthDeclarationError, AuthError } from "./errors.ts";

const MAX_BODY_BYTES = 16_384;
const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** `isSecure` is false only when every origin is this machine over http: cookies are then sent without `Secure`. */
export function readOrigins(
  owner: string,
  origins: readonly string[],
): { allowed: Set<string>; isSecure: boolean } {
  if (!Array.isArray(origins) || origins.length === 0)
    throw new AuthDeclarationError(
      `${owner}: origins is empty. Pass the origin of your web application, e.g. ["https://app.example.com"].`,
    );
  let isSecure = false;
  for (const origin of origins) {
    const url = URL.canParse(origin) ? new URL(origin) : null;
    if (!url || url.origin !== origin)
      throw new AuthDeclarationError(
        `${owner}: "${origin}" is not an origin. Write scheme, host and port only, e.g. https://app.example.com.`,
      );
    const isLocalHttp = url.protocol === "http:" && LOOPBACK.has(url.hostname);
    if (url.protocol !== "https:" && !isLocalHttp)
      throw new AuthDeclarationError(
        `${owner}: "${origin}" is not https. Session cookies are Secure; only localhost may use http.`,
      );
    if (!isLocalHttp) isSecure = true;
  }
  return { allowed: new Set(origins), isSecure };
}

export function readTrustedProxyHops(
  owner: string,
  clientIp: { trustedProxyHops: number } | undefined,
): number {
  const hops = clientIp?.trustedProxyHops;
  if (hops === undefined || !Number.isInteger(hops) || hops < 0 || hops > 10)
    throw new AuthDeclarationError(
      `${owner}: say how the visitor's address is found with clientIp: { trustedProxyHops }. 0 when Bun is reached directly, 1 behind one reverse proxy. Guessing wrong puts every visitor in one request limit, or lets them choose their own address.`,
    );
  return hops;
}

/** Whether a state-changing request came from one of `allowed`. */
export function isFromAllowedOrigin(request: Request, allowed: ReadonlySet<string>): boolean {
  // Fetch Metadata first, when the browser sends it: a request that came from another site, or that the person did not make from a
  // page (`none`), never changes state. `same-site` and `same-origin` go on to the exact Origin list below, which is what keeps
  // sibling hosts (test and production) apart and lets an application whose API sits on another origin of its own site work.
  // A client that does not send the header is judged by the Origin alone.
  const site = request.headers.get("sec-fetch-site");
  if (site === "cross-site" || site === "none") return false;
  const origin = request.headers.get("origin");
  return origin !== null && allowed.has(origin);
}

export function readCookie(request: Request, name: string): string | null {
  for (const part of (request.headers.get("cookie") ?? "").split(";")) {
    const separator = part.indexOf("=");
    if (separator > 0 && part.slice(0, separator).trim() === name)
      return part.slice(separator + 1).trim();
  }
  return null;
}

/** The JSON body, refused when it is not a small object. */
export async function readBody(request: Request): Promise<Record<string, unknown>> {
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

export function json(body: unknown, status = 200, cookies: readonly string[] = []): Response {
  const headers = new Headers({ "content-type": "application/json", "cache-control": "no-store" });
  for (const cookie of cookies) headers.append("set-cookie", cookie);
  return new Response(JSON.stringify(body), { status, headers });
}

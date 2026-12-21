// The apps that ask: which redirect addresses may be trusted, and how a client identified by the URL of its metadata document is
// read without letting that URL turn this server into a way to reach the internal network.
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import type { OAuthClientRecord } from "./oauth-store.ts";

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);
const MAX_REDIRECT_URIS = 10;
const MAX_URL_LENGTH = 2_048;
const MAX_NAME_LENGTH = 100;
const MAX_DOCUMENT_BYTES = 32_768;
const FETCH_TIMEOUT_MS = 5_000;
const MIN_CACHE_MS = 60_000;
const DEFAULT_CACHE_MS = 3_600_000;
const MAX_CACHE_MS = 86_400_000;

export class OAuthClientError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OAuthClientError";
  }
}

export const isLoopbackHost = (host: string): boolean => LOOPBACK_HOSTS.has(host);

/**
 * A redirect address that may be registered: absolute, `https`, or `http` on the machine itself (a native app), without fragment or
 * credentials. Anything else is where an authorization code could be sent to somebody else.
 */
export function checkRedirectUri(value: unknown): string {
  if (typeof value !== "string" || value.length > MAX_URL_LENGTH || !URL.canParse(value))
    throw new OAuthClientError("a redirect URI must be an absolute URL of at most 2048 characters");
  const url = new URL(value);
  if (url.hash || value.includes("#"))
    throw new OAuthClientError("a redirect URI must not have a fragment");
  if (url.username || url.password)
    throw new OAuthClientError("a redirect URI must not carry credentials");
  const isLoopback = url.protocol === "http:" && isLoopbackHost(url.hostname);
  if (url.protocol !== "https:" && !isLoopback)
    throw new OAuthClientError("a redirect URI must be https, or http on localhost");
  return value;
}

export function checkRedirectUris(value: unknown): string[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_REDIRECT_URIS)
    throw new OAuthClientError(`redirect_uris must list from 1 to ${MAX_REDIRECT_URIS} addresses`);
  return [...new Set(value.map(checkRedirectUri))];
}

/**
 * Whether the address the app asked to be sent back to is one it registered: the same text, except that a registered address on
 * the machine itself matches on any port (RFC 8252 section 7.3: a native app takes whichever port is free).
 */
export function matchesRedirect(registered: readonly string[], requested: string): boolean {
  if (registered.includes(requested)) return true;
  if (!URL.canParse(requested)) return false;
  const wanted = new URL(requested);
  if (wanted.protocol !== "http:" || !isLoopbackHost(wanted.hostname)) return false;
  return registered.some((entry) => {
    const own = new URL(entry);
    return (
      own.protocol === "http:" &&
      isLoopbackHost(own.hostname) &&
      own.port === "" &&
      own.hostname === wanted.hostname &&
      own.pathname === wanted.pathname &&
      own.search === wanted.search
    );
  });
}

/** Control characters and the ones that reorder text on a screen. */
const isHiddenCharacter = (code: number): boolean =>
  code <= 0x1f ||
  code === 0x7f ||
  code === 0x200e ||
  code === 0x200f ||
  (code >= 0x202a && code <= 0x202e) ||
  (code >= 0x2066 && code <= 0x2069);

/** Strips what must not reach a screen from a name an app chose for itself. */
function cleanName(value: unknown, fallback: string): string {
  if (typeof value !== "string") return fallback;
  const name = [...value]
    .filter((char) => !isHiddenCharacter(char.codePointAt(0) as number))
    .join("")
    .trim();
  return name ? name.slice(0, MAX_NAME_LENGTH) : fallback;
}

function optionalHttpsUrl(value: unknown, field: string): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string" || value.length > MAX_URL_LENGTH || !URL.canParse(value))
    throw new OAuthClientError(`${field} must be an https URL`);
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password)
    throw new OAuthClientError(`${field} must be an https URL`);
  return value;
}

export interface ClientMetadataInput {
  redirect_uris?: unknown;
  client_name?: unknown;
  client_uri?: unknown;
  logo_uri?: unknown;
  grant_types?: unknown;
  response_types?: unknown;
  token_endpoint_auth_method?: unknown;
}

/** What a registration document may say, checked once for both ways of registering. Public clients only. */
export function readClientMetadata(
  input: ClientMetadataInput,
  options: { requireNoAuth: boolean },
): Pick<OAuthClientRecord, "name" | "uri" | "logoUri" | "redirectUris"> {
  const redirectUris = checkRedirectUris(input.redirect_uris);
  const allowed = new Set(["authorization_code", "refresh_token"]);
  if (input.grant_types !== undefined) {
    if (!Array.isArray(input.grant_types) || !input.grant_types.every((type) => allowed.has(type)))
      throw new OAuthClientError("grant_types may only be authorization_code and refresh_token");
  }
  if (
    input.response_types !== undefined &&
    !(Array.isArray(input.response_types) && input.response_types.every((type) => type === "code"))
  )
    throw new OAuthClientError("response_types may only be code");
  if (
    options.requireNoAuth &&
    input.token_endpoint_auth_method !== undefined &&
    input.token_endpoint_auth_method !== "none"
  )
    throw new OAuthClientError("only public clients are accepted: token_endpoint_auth_method none");
  return {
    redirectUris,
    name: cleanName(input.client_name, "App without a name"),
    uri: optionalHttpsUrl(input.client_uri, "client_uri"),
    logoUri: optionalHttpsUrl(input.logo_uri, "logo_uri"),
  };
}

const isPublicV4 = (address: string): boolean => {
  const [a = 0, b = 0, c = 0] = address.split(".").map(Number);
  if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
  if (a === 100 && b >= 64 && b <= 127) return false;
  if (a === 169 && b === 254) return false;
  if (a === 172 && b >= 16 && b <= 31) return false;
  if (a === 192 && (b === 168 || (b === 0 && c === 0) || (b === 0 && c === 2))) return false;
  if (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) return false;
  if (a === 203 && b === 0 && c === 113) return false;
  return true;
};

/** Whether an address is one of the public internet: not this machine, not a private, link-local or reserved range. */
export function isPublicAddress(address: string): boolean {
  const kind = isIP(address);
  if (kind === 4) return isPublicV4(address);
  if (kind !== 6) return false;
  const lower = address.toLowerCase();
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(lower)?.[1];
  if (mapped) return isPublicV4(mapped);
  if (lower === "::" || lower === "::1") return false;
  const first = Number.parseInt(lower.split(":")[0] || "0", 16);
  // fc00::/7 unique local, fe80::/10 link local, ff00::/8 multicast, 2001:db8::/32 documentation.
  if ((first & 0xfe00) === 0xfc00 || (first & 0xffc0) === 0xfe80 || (first & 0xff00) === 0xff00)
    return false;
  return !lower.startsWith("2001:db8:");
}

export interface MetadataFetching {
  /** Only these hosts may host a client's document. Default: any public host. */
  allowHosts?: readonly string[];
  /** Tests: the network. */
  fetch?: typeof fetch;
  /** Tests: where a host name points. */
  resolveHost?: (host: string) => Promise<string[]>;
  /** Tests only: accept hosts that resolve to private addresses, and plain `localhost` documents. */
  allowPrivateHosts?: boolean;
}

/** Whether a `client_id` is the address of a metadata document rather than an id this server made. */
export const isMetadataClientId = (clientId: string): boolean => /^https?:\/\//i.test(clientId);

/**
 * Reads the document a `client_id` URL names. The URL is chosen by whoever sent the request, so it is checked before and while
 * it is followed: https on the default port with a path, a host that resolves only to public addresses, no redirect, a short
 * wait, a small body. The document must name itself, and carry nothing a public client cannot use.
 */
export async function fetchClientMetadata(
  clientId: string,
  policy: MetadataFetching,
  now: Date,
): Promise<OAuthClientRecord> {
  if (!URL.canParse(clientId)) throw new OAuthClientError("the client_id is not a URL");
  const url = new URL(clientId);
  const isTestHost = policy.allowPrivateHosts === true;
  if (
    clientId.length > MAX_URL_LENGTH ||
    (url.protocol !== "https:" && !(isTestHost && url.protocol === "http:")) ||
    url.pathname === "/" ||
    url.hash ||
    url.username ||
    url.password ||
    url.href !== clientId ||
    (url.port !== "" && !isTestHost)
  )
    throw new OAuthClientError(
      "a metadata client_id must be a normalized https URL with a path, on the default port, without fragment or credentials",
    );
  if (policy.allowHosts && !policy.allowHosts.includes(url.hostname))
    throw new OAuthClientError(`the host ${url.hostname} may not identify apps here`);
  if (!isTestHost) {
    if (isIP(url.hostname.replace(/^\[|\]$/g, "")) !== 0)
      throw new OAuthClientError("a metadata client_id must name a host, not an address");
    const addresses = await (policy.resolveHost ?? defaultResolve)(url.hostname);
    if (addresses.length === 0 || !addresses.every(isPublicAddress))
      throw new OAuthClientError("the host of the client_id does not resolve to a public address");
  }
  const response = await (policy.fetch ?? fetch)(clientId, {
    redirect: "manual",
    headers: { accept: "application/json" },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (response.status !== 200 || !(response.headers.get("content-type") ?? "").includes("json"))
    throw new OAuthClientError("the client_id URL did not answer 200 with JSON");
  const text = await readLimited(response);
  let document: Record<string, unknown>;
  try {
    document = JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw new OAuthClientError("the client metadata document is not JSON");
  }
  if (typeof document !== "object" || document === null || document.client_id !== clientId)
    throw new OAuthClientError("the client_id in the document must be the URL it was read from");
  if (document.client_secret !== undefined || document.client_secret_expires_at !== undefined)
    throw new OAuthClientError("a metadata document must not carry a client secret");
  const metadata = readClientMetadata(document as ClientMetadataInput, { requireNoAuth: true });
  const maxAge = /max-age=(\d+)/.exec(response.headers.get("cache-control") ?? "")?.[1];
  const cacheMs = maxAge
    ? Math.min(MAX_CACHE_MS, Math.max(MIN_CACHE_MS, Number(maxAge) * 1000))
    : DEFAULT_CACHE_MS;
  return {
    id: clientId,
    kind: "metadata",
    ...metadata,
    createdAt: now,
    expiresAt: new Date(now.getTime() + cacheMs),
  };
}

async function defaultResolve(host: string): Promise<string[]> {
  return (await lookup(host, { all: true })).map((entry) => entry.address);
}

/** The body as text, refusing more than the limit while reading (a lying content-length does not help). */
async function readLimited(response: Response): Promise<string> {
  const reader = response.body?.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (reader) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_DOCUMENT_BYTES) {
      await reader.cancel();
      throw new OAuthClientError("the client metadata document is too large");
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

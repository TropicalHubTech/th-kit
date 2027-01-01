// The apps that ask: which redirect addresses may be trusted, and how a client identified by the URL of its metadata document is
// read without letting that URL turn this server into a way to reach the internal network.
import { lookup } from "node:dns/promises";
import http from "node:http";
import https from "node:https";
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
  constructor(
    message: string,
    /** The host may answer next time (it was down or slow): the app is not to be judged by this. */
    readonly transient = false,
  ) {
    super(message);
    this.name = "OAuthClientError";
  }
}

export const isLoopbackHost = (host: string): boolean => LOOPBACK_HOSTS.has(host);

/**
 * Schemes no declaration may name as an app's own: the web ones, and those a browser or a system runs, opens as content or hands
 * to something other than the app that asked.
 */
export const RESERVED_SCHEMES: ReadonlySet<string> = new Set(
  "about blob chrome content data file filesystem ftp http https intent jar javascript mailto sms tel vbscript view-source ws wss".split(
    " ",
  ),
);

/** The scheme of an address that an app on the person's device takes (`cursor`), or null for `http` and `https`. */
export function appSchemeOf(uri: string): string | null {
  const scheme = new URL(uri).protocol.slice(0, -1);
  return scheme === "http" || scheme === "https" ? null : scheme;
}

/**
 * A redirect address that may be registered: absolute, `https`, `http` on the machine itself (a native app) or, when the caller
 * names them, the own scheme of an app (RFC 8252 section 7.1), without fragment or credentials. Anything else is where an
 * authorization code could be sent to somebody else.
 */
export function checkRedirectUri(value: unknown, appSchemes: readonly string[] = []): string {
  if (typeof value !== "string" || value.length > MAX_URL_LENGTH || !URL.canParse(value))
    throw new OAuthClientError("a redirect URI must be an absolute URL of at most 2048 characters");
  const url = new URL(value);
  if (url.hash || value.includes("#"))
    throw new OAuthClientError("a redirect URI must not have a fragment");
  if (url.username || url.password)
    throw new OAuthClientError("a redirect URI must not carry credentials");
  const isLoopback = url.protocol === "http:" && isLoopbackHost(url.hostname);
  if (url.protocol === "https:" || isLoopback) return value;
  const scheme = url.protocol.slice(0, -1);
  // No space or hidden character: they only serve to disguise where an app address goes.
  const isPlain = [...value].every(
    (char) => char !== " " && !isHiddenCharacter(char.codePointAt(0) as number),
  );
  if (appSchemes.includes(scheme) && isPlain) return value;
  const apps = appSchemes.map((name) => `${name}:`).join(", ");
  throw new OAuthClientError(
    `a redirect URI must be https, or http on localhost${apps ? `, or start with one of: ${apps}` : ""}`,
  );
}

export function checkRedirectUris(value: unknown, appSchemes: readonly string[] = []): string[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_REDIRECT_URIS)
    throw new OAuthClientError(`redirect_uris must list from 1 to ${MAX_REDIRECT_URIS} addresses`);
  return [...new Set(value.map((entry) => checkRedirectUri(entry, appSchemes)))];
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
  options: { requireNoAuth: boolean; appSchemes?: readonly string[] },
): Pick<OAuthClientRecord, "name" | "uri" | "logoUri" | "redirectUris"> {
  const redirectUris = checkRedirectUris(input.redirect_uris, options.appSchemes);
  // A client may list grants this server never gives (Claude lists the JWT bearer one): they are ignored, because the token
  // endpoint answers only authorization_code and refresh_token. What it cannot do without is the code it is given here.
  if (input.grant_types !== undefined) {
    if (
      !Array.isArray(input.grant_types) ||
      !input.grant_types.every((type) => typeof type === "string") ||
      !input.grant_types.includes("authorization_code")
    )
      throw new OAuthClientError("grant_types must include authorization_code");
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
  // 0/8 this network, 10/8 private, 127/8 loopback, 224/4 multicast and 240/4 reserved (with the broadcast address).
  if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
  if (a === 100 && b >= 64 && b <= 127) return false;
  if (a === 169 && b === 254) return false;
  if (a === 172 && b >= 16 && b <= 31) return false;
  // 192.0.0/24 protocol assignments, 192.0.2/24 documentation, 192.88.99/24 6to4 relay, 192.168/16 private.
  if (a === 192 && (b === 168 || (b === 0 && (c === 0 || c === 2)) || (b === 88 && c === 99)))
    return false;
  if (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) return false;
  if (a === 203 && b === 0 && c === 113) return false;
  return true;
};

/** The eight 16-bit groups of an IPv6 address, written out in full (an embedded dotted IPv4 counts as two groups). */
function groupsOfV6(address: string): number[] | null {
  let text = address.toLowerCase().split("%")[0] as string;
  const dotted = /(\d+\.\d+\.\d+\.\d+)$/.exec(text)?.[1];
  if (dotted) {
    if (isIP(dotted) !== 4) return null;
    const [a = 0, b = 0, c = 0, d = 0] = dotted.split(".").map(Number);
    text = `${text.slice(0, -dotted.length)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const halves = text.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? (halves[0] as string).split(":") : [];
  const tail = halves.length === 2 && halves[1] ? (halves[1] as string).split(":") : [];
  const missing = 8 - head.length - tail.length;
  if (halves.length === 1 ? missing !== 0 : missing < 1) return null;
  const groups = [...head, ...Array<string>(halves.length === 2 ? missing : 0).fill("0"), ...tail];
  const numbers = groups.map((group) =>
    /^[\da-f]{1,4}$/.test(group) ? Number.parseInt(group, 16) : -1,
  );
  return numbers.length === 8 && numbers.every((group) => group >= 0) ? numbers : null;
}

const v4Of = (high: number, low: number): string =>
  `${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`;

/**
 * Whether an address is one of the public internet. An allowlist for IPv6 (only 2000::/3 global unicast, less what it holds that is
 * not for the internet) and a blocklist for IPv4. Every way of writing an IPv4 address inside an IPv6 one (mapped, compatible,
 * NAT64) is decoded and judged as the IPv4 address it is.
 */
export function isPublicAddress(address: string): boolean {
  const kind = isIP(address);
  if (kind === 4) return isPublicV4(address);
  if (kind !== 6) return false;
  const groups = groupsOfV6(address);
  if (!groups) return false;
  const [g0 = 0, g1 = 0, g2 = 0, g3 = 0, g4 = 0, g5 = 0, g6 = 0, g7 = 0] = groups;
  const embedded = v4Of(g6, g7);
  // ::ffff:a.b.c.d mapped, and ::a.b.c.d compatible (which also covers :: and ::1, whose IPv4 reading is 0.x.x.x).
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && (g5 === 0xffff || g5 === 0))
    return isPublicV4(embedded);
  // 64:ff9b::/96 NAT64 is as public as the IPv4 address it carries; 64:ff9b:1::/48 is for local use.
  if (g0 === 0x64 && g1 === 0xff9b && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0)
    return isPublicV4(embedded);
  if ((g0 & 0xe000) !== 0x2000) return false;
  // 2002::/16 6to4, 2001::/23 protocol assignments (Teredo among them), 2001:db8::/32 and 3fff::/20 documentation.
  if (g0 === 0x2002) return false;
  if (g0 === 0x2001 && (g1 < 0x200 || g1 === 0xdb8)) return false;
  if (g0 === 0x3fff && (g1 & 0xf000) === 0) return false;
  return true;
}

export interface MetadataFetching {
  /** Only these hosts may host a client's document. Default: any public host. A whole host is a wide trust: prefer `allowClientIds`. */
  allowHosts?: readonly string[];
  /** Only these exact `client_id` URLs are read. When given with `allowHosts`, a URL must satisfy both. */
  allowClientIds?: readonly string[];
  /** Tests: replaces the network. The connection guard below does not apply to what this does. */
  fetch?: typeof fetch;
  /** Tests, and an application with its own resolver: where a host name points. */
  resolveHost?: (host: string) => Promise<string[]>;
  /** Tests only: accept hosts that resolve to private addresses, and plain `localhost` documents. */
  allowPrivateHosts?: boolean;
}

interface RawDocument {
  status: number;
  contentType: string;
  cacheControl: string;
  text: string;
}

/**
 * One GET to the address of a document, to the address that was checked and no other: the name is resolved once, by the very lookup
 * the socket connects with (so a second answer from a rebinding resolver never reaches the network), every address it gives must
 * be public, and the connected socket is checked once more. The host stays in the URL, so TLS names it and the `Host` header says
 * it. No redirect is followed, the wait is short and the body is capped while it is read.
 */
function guardedGet(url: URL, policy: MetadataFetching): Promise<RawDocument> {
  const isTestHost = policy.allowPrivateHosts === true;
  const resolveHost = policy.resolveHost ?? defaultResolve;
  const lookupChecked = (
    host: string,
    options: { all?: boolean },
    callback: (error: Error | null, address: unknown, family?: number) => void,
  ) => {
    resolveHost(host)
      .then((addresses) => {
        if (addresses.length === 0 || (!isTestHost && !addresses.every(isPublicAddress)))
          throw new OAuthClientError("the host does not resolve only to public addresses");
        const found = addresses.map((address) => ({ address, family: isIP(address) }));
        if (options.all) callback(null, found);
        else
          callback(
            null,
            (found[0] as (typeof found)[number]).address,
            (found[0] as (typeof found)[number]).family,
          );
      })
      .catch((error: unknown) => callback(error as Error, undefined));
  };
  return new Promise<RawDocument>((resolve, reject) => {
    const open = url.protocol === "https:" ? https.request : http.request;
    const request = open(
      url,
      {
        method: "GET",
        agent: false,
        lookup: lookupChecked as never,
        headers: { accept: "application/json", "user-agent": "kit-auth-oauth" },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      },
      (response) => {
        const chunks: Buffer[] = [];
        let size = 0;
        response.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > MAX_DOCUMENT_BYTES) {
            request.destroy(new OAuthClientError("the client metadata document is too large"));
            return;
          }
          chunks.push(chunk);
        });
        response.on("end", () =>
          resolve({
            status: response.statusCode ?? 0,
            contentType: String(response.headers["content-type"] ?? ""),
            cacheControl: String(response.headers["cache-control"] ?? ""),
            text: Buffer.concat(chunks).toString("utf8"),
          }),
        );
        response.on("error", reject);
      },
    );
    request.on("socket", (socket) => {
      socket.once("connect", () => {
        if (!isTestHost && !isPublicAddress(socket.remoteAddress ?? ""))
          request.destroy(new OAuthClientError("the connection went to a non-public address"));
      });
    });
    request.on("error", reject);
    request.end();
  });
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
  if (policy.allowClientIds && !policy.allowClientIds.includes(clientId))
    throw new OAuthClientError("this client_id is not one this server reads");
  if (!isTestHost && isIP(url.hostname.replace(/^\[|\]$/g, "")) !== 0)
    throw new OAuthClientError("a metadata client_id must name a host, not an address");
  let answer: RawDocument;
  if (policy.fetch) {
    // A test's network. The old two-step check stays for the resolver hook, which is the only part of it a test can reach.
    if (!isTestHost) {
      const addresses = await (policy.resolveHost ?? defaultResolve)(url.hostname);
      if (addresses.length === 0 || !addresses.every(isPublicAddress))
        throw new OAuthClientError(
          "the host of the client_id does not resolve to a public address",
        );
    }
    const response = await policy.fetch(clientId, {
      redirect: "manual",
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    answer = {
      status: response.status,
      contentType: response.headers.get("content-type") ?? "",
      cacheControl: response.headers.get("cache-control") ?? "",
      text: await readLimited(response),
    };
  } else answer = await guardedGet(url, policy);
  if (answer.status >= 500)
    throw new OAuthClientError("the client_id URL is not available right now", true);
  if (answer.status !== 200 || !answer.contentType.includes("json"))
    throw new OAuthClientError("the client_id URL did not answer 200 with JSON");
  const text = answer.text;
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
  const maxAge = /max-age=(\d+)/.exec(answer.cacheControl)?.[1];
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

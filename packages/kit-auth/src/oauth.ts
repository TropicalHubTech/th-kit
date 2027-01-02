// An OAuth 2.1 authorization server for the apps that agents and assistants connect to (MCP servers above all): a person who is
// already signed in to the application allows an assistant to act in their name, and the assistant receives short-lived tokens
// that stop working the moment the person takes the permission back or leaves.
//
// The kit keeps what is the same in every application: the discovery documents (RFC 8414, RFC 9728), client registration (a
// metadata document the app hosts, or dynamic registration), the authorization code with PKCE S256, tokens bound to one resource
// (RFC 8707), refresh tokens that rotate, and the answers of RFC 6749. What is the application's stays in hooks: who the person is
// (its session), the consent page and what each scope means, whether the person still counts, and what to tell the screens.
import { createHash, timingSafeEqual } from "node:crypto";
import { clientAddress, networkKeys } from "./network.ts";
import { generateToken, hashToken, keyedHash, safeEqualHex } from "./crypto.ts";
import { AuthDeclarationError } from "./errors.ts";
import type { PeerSource } from "./http.ts";
import {
  appSchemeOf,
  fetchClientMetadata,
  isLoopbackHost,
  isMetadataClientId,
  matchesRedirect,
  OAuthClientError,
  readClientMetadata,
  RESERVED_SCHEMES,
  type ClientMetadataInput,
  type MetadataFetching,
} from "./oauth-client.ts";
import type {
  OAuthClientRecord,
  OAuthGrantRecord,
  OAuthStore,
  OAuthTokenRecord,
} from "./oauth-store.ts";

const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
const MAX_FORM_BYTES = 8_192;
const MAX_REGISTRATION_BYTES = 16_384;
const MAX_STATE_LENGTH = 1_024;
/** What the consent page and the sign-in return path carry: both stay under the 4000 characters an application may accept. */
const MAX_TICKET_LENGTH = 3_000;
const MAX_RETURN_LENGTH = 3_800;
/** How long a registered app nobody allowed must have existed before a full table may make room by removing it. */
const EVICT_UNUSED_AFTER_MS = HOUR_MS;
/** What a limiter that failed or answered nonsense asks callers to wait: never a pass. */
const LIMITER_FAILED_WAIT = 60;
const OFFLINE_ACCESS = "offline_access";
const VERIFIER = /^[\w\-.~]{43,128}$/;
const CHALLENGE = /^[\w-]{43}$/;

/** A refusal of the protocol: `code` is the RFC 6749 name, `description` says what to change. */
export type OAuthErrorCode =
  | "invalid_request"
  | "invalid_client"
  | "invalid_grant"
  | "unauthorized_client"
  | "unsupported_grant_type"
  | "unsupported_response_type"
  | "invalid_scope"
  | "invalid_target"
  | "access_denied"
  | "invalid_client_metadata"
  | "invalid_redirect_uri"
  | "temporarily_unavailable";

export class OAuthError extends Error {
  readonly code: OAuthErrorCode;
  constructor(code: OAuthErrorCode, description: string) {
    super(description);
    this.name = "OAuthError";
    this.code = code;
  }
}

export interface OAuthLifetimes {
  /** An authorization code, from the person's answer to the token request. Default 1 minute. */
  codeMs?: number;
  /** An access token. Default 15 minutes. */
  accessMs?: number;
  /** A refresh token: every exchange gives a new one this long. Default 30 days. */
  refreshMs?: number;
  /** A grant, however often it is renewed. The person allows again after it. Default 180 days. */
  grantMs?: number;
  /** The consent screen, from the app's request to the person's answer. Default 10 minutes. */
  consentMs?: number;
}

export interface OAuthLimits {
  /** Registrations from one network in an hour. Default 120: Claude's servers share their addresses. */
  registerPerHour?: number;
  /** Token and revocation requests from one network in a minute. Default 600. */
  tokenPerMinute?: number;
  /** Authorization requests from one network in a minute. Default 120. */
  authorizePerMinute?: number;
  /** Registered apps no person allowed that one network may hold at a time (it evicts its own oldest after an hour). Default 20. */
  maxUnusedAppsPerNetwork?: number;
  /** Registered apps no person ever allowed, at one time. They are purged after `registeredClientDays`, so the cap heals. Default 2000. */
  maxRegisteredClients?: number;
  /** Reads of an app's metadata document that one network can start in a minute, apart from the token limit. Default 30. */
  metadataFetchesPerMinute?: number;
  /** Reads of metadata documents in flight at once, for the whole process. Default 8. */
  maxConcurrentMetadataFetches?: number;
}

/**
 * Where the limits count. The default lives in the memory of one process, so a second process, or a restart, counts on its own:
 * pass one over a shared store (Redis, the database) when several processes serve the same endpoints.
 */
export interface OAuthRateLimiter {
  /** Counts one more hit under `key` in a fixed window. 0 when it is allowed, else the seconds to wait. */
  hit(key: string, max: number, windowMs: number, at: Date): number | Promise<number>;
}

export interface OAuthClientRegistration {
  /**
   * Apps identified by the URL of a document they host (Client ID Metadata Documents). The way Claude and the MCP revision of
   * 2026-07-28 prefer. `false` turns it off. Default on.
   */
  metadata?: false | MetadataFetching;
  /** Apps that register themselves (RFC 7591). Deprecated by the MCP revision of 2026-07-28 but what older clients speak. Default on. */
  dynamic?:
    | false
    | {
        registeredClientDays?: number;
        /**
         * Own schemes of native apps that a registered app may be sent back to, such as `["cursor", "vscode"]` for
         * `cursor://...` (RFC 8252 section 7.1). Default none: only `https` and `http` on localhost. Any program on the person's
         * device can claim a scheme, so name only those of the apps you expect; PKCE keeps the code useless to another one.
         */
        appSchemes?: readonly string[];
      };
}

/** A grant as the application sees it: the permission, the app it names and when it was used. No secret. */
export interface OAuthGrant {
  id: string;
  version: number;
  subject: string;
  clientId: string;
  clientName: string;
  clientUri: string | null;
  scopes: string[];
  resource: string;
  createdAt: Date;
  lastUsedAt: Date | null;
  revokedAt: Date | null;
  expiresAt: Date;
}

export type OAuthRevocation =
  | "person"
  | "client"
  | "reuse"
  | "code_reuse"
  | "inactive"
  | "not_recorded";

/** What the consent screen shows about the request. Every value that came from the app is self-asserted. */
export interface ConsentDetails {
  client: {
    id: string;
    name: string;
    uri: string | null;
    logoUri: string | null;
    kind: "registered" | "metadata";
    /** For an app identified by a document: the host that serves it. The name is the app's word; this is not. */
    host: string | null;
  };
  /** Where the person is sent back to: show the host. For the own scheme of an app it is `scheme://`, since nothing else in it counts. */
  redirectHost: string;
  /**
   * The scheme of the native app that takes the answer (`cursor`): say that it opens a program on this device, and that the name
   * above is only its word. Null for `https` and localhost.
   */
  redirectAppScheme: string | null;
  redirectIsLoopback: boolean;
  /** What the app asks for, in the order declared. The person may allow a part of it. */
  scopes: string[];
  resource: string;
  expiresAt: Date;
}

/**
 * An error the protocol says to take to the app, whose address nobody vouched for: the person is told, and goes there only if they
 * choose to (RFC 9700 section 4.11.2).
 */
export interface RedirectErrorDetails {
  client: ConsentDetails["client"];
  error: OAuthErrorCode;
  /** What is wrong with the request. It may quote the request: escape it. */
  description: string;
  /** The app's address with the error, its `state` and the issuer: for a link the person clicks, never to follow by itself. */
  redirectTo: string;
  /** As in `ConsentDetails`: show it next to the link. */
  redirectHost: string;
  redirectAppScheme: string | null;
}

/** Who made what `onError` is told: `client` is the request itself, `server` is something of yours (or of the kit) that failed. */
export type OAuthFault = "client" | "server";

export interface VerifiedToken {
  subject: string;
  scopes: string[];
  grantId: string;
  clientId: string;
}

export interface OAuthDeclaration {
  /** The origin of this server, as clients reach it (`https://app.example.com`). Tokens and documents name it exactly. */
  issuer: string;
  /** The URLs clients enter for the servers that accept the tokens (`https://app.example.com/mcp`). A token is for one. */
  resources: readonly string[];
  /** The scopes an app may ask for. Their meaning is yours: the kit only carries them. */
  scopes: readonly string[];
  /** What an app that asks for none gets to choose from. Default all. */
  defaultScopes?: readonly string[];
  /** 32 or more random characters, outside the repository: signs the consent request. */
  secret: string;
  store: OAuthStore;
  clientRegistration?: OAuthClientRegistration;
  /** The signed-in person of this request (your session), or null. Never read the answer of an unverified cookie. */
  currentSubject(request: Request): Promise<string | null> | string | null;
  /** The page that signs a person in and comes back to `returnTo` (a path with its query). Answer a redirect to your sign-in. */
  redirectToSignIn(input: { request: Request; returnTo: string }): Response | Promise<Response>;
  /**
   * The consent page: answer the HTML, or redirect to a page of yours with `ticket` in it. The person's answer goes to
   * `server.decide({ ticket, subject, approve, scopes })` from a route of yours that checks the session and the Origin.
   */
  renderConsent(input: {
    request: Request;
    subject: string;
    ticket: string;
    details: ConsentDetails;
  }): Response | Promise<Response>;
  /**
   * The page for an error that is not taken back by itself: answer HTML that says what is wrong and links to `redirectTo`,
   * showing `redirectHost`. Default a plain page in English. The app is not one you vouch for, so do not redirect from here
   * unless you have your own reason to trust that address.
   */
  renderRedirectError?(
    input: RedirectErrorDetails & { request: Request },
  ): Response | Promise<Response>;
  /**
   * Scopes that come with another: `{ write: ["read"] }` says that asking for `write` is asking for `read` too (the application
   * cannot write without reading). Applied to what the app asked, before the person sees it.
   */
  impliedScopes?: Readonly<Record<string, readonly string[]>>;
  /** Whether the person still counts. Asked at every token request, so a person who left loses their tokens at once. */
  subjectStillActive(subject: string): Promise<boolean> | boolean;
  /**
   * A person allowed an app (a grant was made). Write your audit here: when this throws, the grant is ended before any token is
   * handed over, the app is answered `temporarily_unavailable` and has to ask again, so nothing is allowed that was not recorded.
   */
  onGrant?: (grant: OAuthGrant) => void | Promise<void>;
  /** A grant was used for the first time in an hour (at most once an hour). */
  onUse?: (grant: OAuthGrant) => void | Promise<void>;
  /** A grant ended: the person took it back, the app did, a refresh token was copied, or the person left. */
  onRevoke?: (grant: OAuthGrant, reason: OAuthRevocation) => void | Promise<void>;
  /**
   * For your log, never with a secret. `context.fault` says who made it: `client` when reading what a request named failed (a
   * document that is wrong, a name that does not resolve, TLS, a timeout) or its body stopped arriving, which anybody can cause
   * and needs no alarm; `server` when a store, a hook, the limiter or the kit failed, which does.
   */
  onError?: (error: unknown, context: { fault: OAuthFault }) => void;
  lifetimes?: OAuthLifetimes;
  limits?: OAuthLimits;
  /** Where the limits count. Default: memory of this process. */
  rateLimiter?: OAuthRateLimiter;
  /** Proxies between the visitor and the server, for the address the limits count: 0 when Bun is reached directly. Default 0. */
  trustedProxyHops?: 0 | 1;
  /** Paths of the endpoints, default `/oauth/authorize`, `/oauth/token`, `/oauth/register` and `/oauth/revoke`. */
  paths?: Partial<Record<"authorize" | "token" | "register" | "revoke", string>>;
  /** Start of the tokens, so a leaked one says what it is. Default `oauth`. */
  tokenPrefix?: string;
  /** Tests only: the clock. */
  now?: () => Date;
}

export type OAuthHandler = (request: Request, server: PeerSource) => Promise<Response>;

export interface OAuthServer {
  /** Give to `Bun.serve({ routes })`: the discovery documents and the four endpoints. */
  routes: Record<string, { GET: OAuthHandler } | { POST: OAuthHandler }>;
  /** The scopes to ask in the 401 of the protected resource (`scope="..."`). */
  challengeScope: string;
  /** Where the protected resource metadata of a resource is (the first one by default): what the 401 points to. */
  resourceMetadataUrl(resource?: string): string;
  /** The RFC 8414 document, as served. */
  authorizationServerMetadata(): Record<string, unknown>;
  /** The RFC 9728 document of a resource, as served. */
  protectedResourceMetadata(resource?: string): Record<string, unknown>;
  /** What a consent ticket asks, for the page. Null when the ticket is unknown, expired, tampered with or the person's other. */
  describe(input: { ticket: string; subject: string }): Promise<ConsentDetails | null>;
  /**
   * The person's answer. Where to send the browser next: the app's `redirect_uri` with the code (or `access_denied`). `scopes` are
   * the ones allowed, among those asked (default all asked). Throws `OAuthError` when the ticket does not count or `scopes` goes
   * beyond what was asked.
   */
  decide(input: {
    ticket: string;
    subject: string;
    approve: boolean;
    scopes?: readonly string[];
  }): Promise<{ redirectTo: string }>;
  /**
   * Who an access token (or a request carrying it as `Authorization: Bearer`) is, or null: unknown, expired, taken back, for
   * another resource, or of a person who no longer counts. Every answer comes from the store, so taking back is immediate.
   */
  verifyAccessToken(
    input: Request | string,
    options?: { resource?: string },
  ): Promise<VerifiedToken | null>;
  /** The live grants of a person, oldest first. */
  listGrants(subject: string): Promise<OAuthGrant[]>;
  /** Ends a grant of this person and every token it made. The grant, or null when there is none of theirs to end. */
  revokeGrant(subject: string, grantId: string): Promise<OAuthGrant | null>;
  /** Ends every grant of a person (call it when they leave). */
  revokeAllOf(subject: string, reason?: OAuthRevocation): Promise<OAuthGrant[]>;
  /** Removes what stopped counting. Call it from a job now and then. */
  purge(): Promise<void>;
}

function duration(where: string, value: number | undefined, fallback: number): number {
  const chosen = value ?? fallback;
  if (!Number.isInteger(chosen) || chosen < 1 || chosen > 3_650 * DAY_MS)
    throw new AuthDeclarationError(
      `${where} must be a whole number of milliseconds from 1 to ${3_650 * DAY_MS}, got ${chosen}.`,
    );
  return chosen;
}

function count(where: string, value: number | undefined, fallback: number): number {
  const chosen = value ?? fallback;
  if (!Number.isInteger(chosen) || chosen < 1)
    throw new AuthDeclarationError(`${where} must be a whole number from 1, got ${chosen}.`);
  return chosen;
}

const originOf = (where: string, value: string): URL => {
  if (!URL.canParse(value))
    throw new AuthDeclarationError(
      `${where} must be an absolute URL such as https://app.example.com.`,
    );
  return new URL(value);
};

/** A resource compares the way URLs do, without a trailing slash: the form clients are told to send. */
const canonical = (resource: string): string => {
  const url = new URL(resource);
  return `${url.origin}${url.pathname === "/" ? "" : url.pathname.replace(/\/$/, "")}`;
};

const NO_STORE = { "cache-control": "no-store", pragma: "no-cache" } as const;

const jsonResponse = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...NO_STORE, ...headers },
  });

const errorResponse = (
  error: OAuthErrorCode,
  description: string,
  status = 400,
  headers: Record<string, string> = {},
) => jsonResponse({ error, error_description: description }, status, headers);

const escapeHtml = (text: string): string =>
  text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

/** The default of `renderRedirectError`: nothing of the app but the address, which is the part it could not make up. */
const redirectErrorPage = ({
  error,
  description,
  redirectTo,
  redirectHost,
}: RedirectErrorDetails) =>
  new Response(
    `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>This request cannot continue</title>
<h1>This request cannot continue</h1>
<p>${escapeHtml(description)} <code>${escapeHtml(error)}</code></p>
<p>The app asked to be sent back to <strong>${escapeHtml(redirectHost)}</strong>. Continue only if you trust that address.</p>
<p><a href="${escapeHtml(redirectTo)}" rel="noreferrer">Continue to ${escapeHtml(redirectHost)}</a></p>
`,
    {
      status: 400,
      headers: {
        "content-type": "text/html; charset=utf-8",
        "referrer-policy": "no-referrer",
        ...NO_STORE,
      },
    },
  );

const bearerOf = (request: Request): string | null =>
  /^Bearer +(\S+)$/i.exec(request.headers.get("authorization") ?? "")?.[1] ?? null;

const MAX_WINDOWS = 10_000;

/** Fixed windows by key, in memory: a restart gives a fresh start, which nobody outside can cause. */
export function createMemoryRateLimiter(): OAuthRateLimiter {
  const windows = new Map<string, { start: number; count: number }>();
  let swept = 0;
  return {
    hit(key, max, windowMs, now) {
      const at = now.getTime();
      let window = windows.get(key);
      if (!window || at - window.start >= windowMs) {
        // Cleaning costs a pass over the map: once a window at most, and the map never grows past its cap, oldest first.
        if (windows.size >= MAX_WINDOWS && at - swept >= windowMs) {
          swept = at;
          for (const [known, other] of windows)
            if (at - other.start >= windowMs) windows.delete(known);
        }
        for (const known of windows.keys()) {
          if (windows.size < MAX_WINDOWS) break;
          windows.delete(known);
        }
        window = { start: at, count: 0 };
        windows.set(key, window);
      }
      window.count += 1;
      return window.count <= max
        ? 0
        : Math.max(1, Math.ceil((window.start + windowMs - at) / 1000));
    },
  };
}

/** What a request that can not be framed carries: a page that asks a person to allow something must never sit in another site's frame. */
const FRAME_PROTECTION = {
  "content-security-policy": "frame-ancestors 'none'",
  "x-frame-options": "DENY",
} as const;
const unframed = (response: Response): Response => {
  try {
    for (const [name, value] of Object.entries(FRAME_PROTECTION)) response.headers.set(name, value);
    return response;
  } catch {
    // Headers of a response that came from a fetch are immutable: copy it.
    const copy = new Response(response.body, response);
    for (const [name, value] of Object.entries(FRAME_PROTECTION)) copy.headers.set(name, value);
    return copy;
  }
};

/**
 * Removes what stopped counting: codes, tokens, answered consent requests and grants that ended 30 days ago, and registered apps no
 * person ever allowed after `registeredClientDays` (default 7). The server calls it when its table of apps is full; call it from a
 * job too (a day apart is enough), with the same store, since a table nobody purges only grows.
 */
export async function purgeOAuth(
  store: OAuthStore,
  options: { now?: Date; registeredClientDays?: number } = {},
): Promise<void> {
  const at = (options.now ?? new Date()).getTime();
  await store.purge(
    new Date(at - 30 * DAY_MS),
    new Date(at - (options.registeredClientDays ?? 7) * DAY_MS),
  );
}

/** Declares the authorization server of an application. A wrong declaration fails now, with the fix in the message. */
export function defineOAuthServer(declaration: OAuthDeclaration): OAuthServer {
  const issuerUrl = originOf("issuer", declaration.issuer);
  const isLoopbackIssuer = isLoopbackHost(issuerUrl.hostname);
  if (issuerUrl.protocol !== "https:" && !isLoopbackIssuer)
    throw new AuthDeclarationError(
      `issuer ${declaration.issuer} must be https (http is only for localhost): tokens and codes travel over it.`,
    );
  if (declaration.issuer !== issuerUrl.origin)
    throw new AuthDeclarationError(
      `issuer must be an origin without a path or a trailing slash: use ${issuerUrl.origin}.`,
    );
  const issuer = issuerUrl.origin;
  if (declaration.resources.length === 0)
    throw new AuthDeclarationError(
      "resources must list at least one URL that accepts the tokens, such as https://app.example.com/mcp.",
    );
  const resources = declaration.resources.map((resource) => {
    const url = originOf("each resource", resource);
    if (url.hash)
      throw new AuthDeclarationError(`resource ${resource} must not have a fragment (RFC 8707).`);
    return canonical(resource);
  });
  if (declaration.scopes.length === 0)
    throw new AuthDeclarationError("scopes must name at least one scope an app may ask for.");
  for (const scope of declaration.scopes)
    if (!/^[\x21\x23-\x5b\x5d-\x7e]+$/.test(scope) || scope === OFFLINE_ACCESS)
      throw new AuthDeclarationError(
        `scope "${scope}" is not valid: use visible characters without spaces or quotes, and leave ${OFFLINE_ACCESS} out (refresh tokens are always issued).`,
      );
  const scopes = [...new Set(declaration.scopes)];
  const defaultScopes = [...(declaration.defaultScopes ?? scopes)];
  if (defaultScopes.length === 0 || defaultScopes.some((scope) => !scopes.includes(scope)))
    throw new AuthDeclarationError("defaultScopes must be a non-empty part of scopes.");
  if (typeof declaration.secret !== "string" || declaration.secret.length < 32)
    throw new AuthDeclarationError(
      "secret must have 32 or more random characters (openssl rand -base64 32), kept outside the repository.",
    );
  const registration = declaration.clientRegistration ?? {};
  const metadataPolicy = registration.metadata === false ? null : (registration.metadata ?? {});
  const dynamicPolicy = registration.dynamic === false ? null : (registration.dynamic ?? {});
  if (!metadataPolicy && !dynamicPolicy)
    throw new AuthDeclarationError(
      "clientRegistration turns both ways off: leave metadata or dynamic on, or no app can ever be known.",
    );
  const appSchemes = [...((dynamicPolicy && dynamicPolicy.appSchemes) || [])];
  for (const scheme of appSchemes)
    if (!/^[a-z][a-z0-9+.-]{1,63}$/.test(scheme) || RESERVED_SCHEMES.has(scheme))
      throw new AuthDeclarationError(
        `clientRegistration.dynamic.appSchemes: "${scheme}" cannot be the scheme of an app: write it in lowercase without "://" (cursor, com.example.app), and not one of the web or of the system (${[...RESERVED_SCHEMES].join(", ")}).`,
      );
  const implied = declaration.impliedScopes ?? {};
  for (const [scope, also] of Object.entries(implied))
    for (const name of [scope, ...also])
      if (!declaration.scopes.includes(name))
        throw new AuthDeclarationError(`impliedScopes names ${name}, which is not in scopes.`);
  const prefix = declaration.tokenPrefix ?? "oauth";
  if (!/^[a-z][a-z0-9]{1,15}$/.test(prefix))
    throw new AuthDeclarationError("tokenPrefix must be 2 to 16 lowercase letters or digits.");

  const lifetimes = {
    code: duration("lifetimes.codeMs", declaration.lifetimes?.codeMs, MINUTE_MS),
    access: duration("lifetimes.accessMs", declaration.lifetimes?.accessMs, 15 * MINUTE_MS),
    refresh: duration("lifetimes.refreshMs", declaration.lifetimes?.refreshMs, 30 * DAY_MS),
    grant: duration("lifetimes.grantMs", declaration.lifetimes?.grantMs, 180 * DAY_MS),
    consent: duration("lifetimes.consentMs", declaration.lifetimes?.consentMs, 10 * MINUTE_MS),
  };
  const limits = {
    registerPerHour: count("limits.registerPerHour", declaration.limits?.registerPerHour, 120),
    tokenPerMinute: count("limits.tokenPerMinute", declaration.limits?.tokenPerMinute, 600),
    authorizePerMinute: count(
      "limits.authorizePerMinute",
      declaration.limits?.authorizePerMinute,
      120,
    ),
    maxRegisteredClients: count(
      "limits.maxRegisteredClients",
      declaration.limits?.maxRegisteredClients,
      2_000,
    ),
    maxUnusedAppsPerNetwork: count(
      "limits.maxUnusedAppsPerNetwork",
      declaration.limits?.maxUnusedAppsPerNetwork,
      20,
    ),
    metadataFetchesPerMinute: count(
      "limits.metadataFetchesPerMinute",
      declaration.limits?.metadataFetchesPerMinute,
      30,
    ),
    maxConcurrentMetadataFetches: count(
      "limits.maxConcurrentMetadataFetches",
      declaration.limits?.maxConcurrentMetadataFetches,
      8,
    ),
  };
  const registeredClientDays = count(
    "clientRegistration.dynamic.registeredClientDays",
    dynamicPolicy ? dynamicPolicy.registeredClientDays : undefined,
    7,
  );
  const paths = {
    authorize: declaration.paths?.authorize ?? "/oauth/authorize",
    token: declaration.paths?.token ?? "/oauth/token",
    register: declaration.paths?.register ?? "/oauth/register",
    revoke: declaration.paths?.revoke ?? "/oauth/revoke",
  };
  for (const [name, path] of Object.entries(paths))
    if (!path.startsWith("/")) throw new AuthDeclarationError(`paths.${name} must start with "/".`);

  const { store } = declaration;
  const now = declaration.now ?? (() => new Date());
  const limiter = declaration.rateLimiter ?? createMemoryRateLimiter();
  /** Seconds to wait, 0 when allowed. A limiter that answers with something that is not a number refuses: never let it through by mistake. */
  const take = async (key: string, max: number, windowMs: number): Promise<number> => {
    try {
      const wait = Number(await limiter.hit(key, max, windowMs, now()));
      return Number.isFinite(wait) ? wait : LIMITER_FAILED_WAIT;
    } catch (error) {
      report(error);
      return LIMITER_FAILED_WAIT;
    }
  };
  let metadataInFlight = 0;
  const hops = declaration.trustedProxyHops ?? 0;
  const ticketKey = keyedHash(declaration.secret, "oauth-ticket-key", issuer);
  const accessPattern = new RegExp(`^${prefix}_at_[\\w-]{43}$`);
  const refreshPattern = new RegExp(`^${prefix}_rt_[\\w-]{43}$`);

  const report = (error: unknown, fault: OAuthFault = "server") => {
    try {
      declaration.onError?.(error, { fault });
    } catch {
      // A failing reporter must not change the answer.
    }
  };
  /** A hook that fails must not change what the person or the app is told. */
  const tell = async (run: () => void | Promise<void> | undefined) => {
    try {
      await run();
    } catch (error) {
      report(error);
    }
  };

  const networkOf = (request: Request, server: PeerSource): string =>
    networkKeys(
      clientAddress({
        forwardedFor: request.headers.get("x-forwarded-for"),
        peer: server.requestIP(request)?.address ?? "unknown",
        trustedProxyHops: hops,
      }),
      64,
    ).network;
  const tooMany = (wait: number) =>
    errorResponse("temporarily_unavailable", "Too many requests: wait and try again.", 429, {
      "retry-after": String(wait),
    });

  // ---- documents ---------------------------------------------------------------------------------------------------------------
  const pathOfResource = (resource: string) => new URL(resource).pathname;
  const metadataPathOf = (resource: string) =>
    `/.well-known/oauth-protected-resource${pathOfResource(resource) === "/" ? "" : pathOfResource(resource)}`;
  const resourceName = (resource?: string): string => {
    const wanted = canonical(resource ?? (resources[0] as string));
    if (!resources.includes(wanted))
      throw new AuthDeclarationError(
        `${resource} is not one of the declared resources: ${resources.join(", ")}.`,
      );
    return wanted;
  };
  const authorizationServerMetadata = () => ({
    issuer,
    authorization_endpoint: `${issuer}${paths.authorize}`,
    token_endpoint: `${issuer}${paths.token}`,
    revocation_endpoint: `${issuer}${paths.revoke}`,
    ...(dynamicPolicy ? { registration_endpoint: `${issuer}${paths.register}` } : {}),
    scopes_supported: [...scopes, OFFLINE_ACCESS],
    response_types_supported: ["code"],
    response_modes_supported: ["query"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    token_endpoint_auth_methods_supported: ["none"],
    revocation_endpoint_auth_methods_supported: ["none"],
    code_challenge_methods_supported: ["S256"],
    authorization_response_iss_parameter_supported: true,
    ...(metadataPolicy ? { client_id_metadata_document_supported: true } : {}),
  });
  const protectedResourceMetadata = (resource?: string) => ({
    resource: resourceName(resource),
    authorization_servers: [issuer],
    bearer_methods_supported: ["header"],
    scopes_supported: [...scopes],
  });
  const publicJson = (body: unknown) =>
    new Response(JSON.stringify(body), {
      headers: {
        "content-type": "application/json",
        "cache-control": "public, max-age=60",
        "access-control-allow-origin": "*",
      },
    });

  // ---- the consent request, signed so nothing about it is stored until the person answers --------------------------------------
  interface Ticket {
    c: string;
    r: string;
    s: string[];
    st: string | null;
    ch: string;
    res: string;
    sub: string;
    exp: number;
    /** Its own id: a request is answered once. */
    j: string;
  }
  const sealTicket = (ticket: Ticket): string => {
    const body = Buffer.from(JSON.stringify(ticket)).toString("base64url");
    return `${body}.${keyedHash(ticketKey, "ticket", body)}`;
  };
  const openTicket = (value: string, subject: string): Ticket | null => {
    const [body = "", signature = ""] = value.split(".");
    if (!body || !/^[\da-f]{64}$/.test(signature)) return null;
    if (!safeEqualHex(keyedHash(ticketKey, "ticket", body), signature)) return null;
    try {
      const ticket = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as Ticket;
      return ticket.exp > now().getTime() && ticket.sub === subject && typeof ticket.j === "string"
        ? ticket
        : null;
    } catch {
      return null;
    }
  };

  // ---- clients -----------------------------------------------------------------------------------------------------------------
  async function resolveClient(clientId: string, network: string): Promise<OAuthClientRecord> {
    const at = now();
    const known = await store.findClient(clientId);
    if (known && (known.kind === "registered" || (known.expiresAt && known.expiresAt > at)))
      return known;
    if (!isMetadataClientId(clientId) || !metadataPolicy)
      throw new OAuthError("invalid_client", "Unknown client_id.");
    // Reading a document a visitor chose is the costly part: its own limit, and a few at a time.
    const wait = await take(`metadata:${network}`, limits.metadataFetchesPerMinute, MINUTE_MS);
    if (wait > 0 || metadataInFlight >= limits.maxConcurrentMetadataFetches) {
      if (known) return known;
      throw new OAuthError("temporarily_unavailable", "Try again in a moment.");
    }
    metadataInFlight += 1;
    let isRead = false;
    try {
      const client = await fetchClientMetadata(clientId, metadataPolicy, at);
      isRead = true;
      await store.saveClient(client);
      return client;
    } catch (error) {
      // What went wrong stays in the log: the answer is the same whatever the address is, so nobody learns what can be reached.
      // Until the document was read, whoever named it made the failure; after that it is the store.
      report(error, isRead ? "server" : "client");
      const isTransient = isRead || !(error instanceof OAuthClientError) || error.transient;
      // A stale copy still says who the app is, if its host is down for a moment.
      if (known && isTransient) return known;
      // A host that is down for a moment is not an app that does not exist: the app asks again instead of giving up.
      if (isTransient) throw new OAuthError("temporarily_unavailable", "Try again in a moment.");
      throw new OAuthError("invalid_client", "The app could not be verified.");
    } finally {
      metadataInFlight -= 1;
    }
  }

  const clientViewOf = (client: OAuthClientRecord): ConsentDetails["client"] => ({
    id: client.id,
    name: client.name,
    uri: client.uri,
    logoUri: client.logoUri,
    kind: client.kind,
    host: client.kind === "metadata" ? new URL(client.id).host : null,
  });

  const viewOf = async (grant: OAuthGrantRecord): Promise<OAuthGrant> => {
    const client = await store.findClient(grant.clientId);
    return {
      id: grant.id,
      version: grant.version,
      subject: grant.subject,
      clientId: grant.clientId,
      clientName: client?.name ?? "App",
      clientUri: client?.uri ?? null,
      scopes: grant.scopes,
      resource: grant.resource,
      createdAt: grant.createdAt,
      lastUsedAt: grant.lastUsedAt,
      revokedAt: grant.revokedAt,
      expiresAt: grant.expiresAt,
    };
  };

  async function ended(grant: OAuthGrantRecord | null, reason: OAuthRevocation) {
    if (!grant) return null;
    const view = await viewOf(grant);
    await tell(() => declaration.onRevoke?.(view, reason));
    return view;
  }

  // ---- the authorization endpoint ------------------------------------------------------------------------------------------------
  const redirectUrl = (redirectUri: string, params: Record<string, string | null>): string => {
    const url = new URL(redirectUri);
    for (const [name, value] of Object.entries({ ...params, iss: issuer }))
      if (value !== null) url.searchParams.set(name, value);
    return url.toString();
  };
  const redirectWith = (redirectUri: string, params: Record<string, string | null>): Response =>
    new Response(null, {
      status: 302,
      headers: { location: redirectUrl(redirectUri, params), ...NO_STORE },
    });

  const resourceOf = (values: string[]): string => {
    if (values.length > 1) throw new OAuthError("invalid_target", "Name one resource.");
    if (values.length === 0) {
      if (resources.length === 1) return resources[0] as string;
      throw new OAuthError("invalid_target", "Name the resource the token is for (resource).");
    }
    if (!URL.canParse(values[0] as string) || !resources.includes(canonical(values[0] as string)))
      throw new OAuthError(
        "invalid_target",
        "This server does not issue tokens for that resource.",
      );
    return canonical(values[0] as string);
  };

  /**
   * Whether an error may be taken to this address with no click: the person's own machine, or an app whose document you named
   * (`allowClientIds`, `allowHosts`). Anybody can register any address, and a request that is wrong on purpose would then make
   * this server send people there (RFC 9700 section 4.11.2).
   */
  const isVouchedFor = (client: OAuthClientRecord, redirectUri: string): boolean => {
    if (!appSchemeOf(redirectUri) && isLoopbackHost(new URL(redirectUri).hostname)) return true;
    if (client.kind !== "metadata" || !metadataPolicy) return false;
    const { allowHosts, allowClientIds } = metadataPolicy;
    if (!allowHosts && !allowClientIds) return false;
    return (
      (!allowHosts || allowHosts.includes(new URL(client.id).hostname)) &&
      (!allowClientIds || allowClientIds.includes(client.id))
    );
  };

  async function authorize(request: Request, server: PeerSource): Promise<Response> {
    const network = networkOf(request, server);
    const wait = await take(`authorize:${network}`, limits.authorizePerMinute, MINUTE_MS);
    if (wait > 0) return tooMany(wait);
    const url = new URL(request.url);
    const query = url.searchParams;
    let client: OAuthClientRecord;
    const redirectUri = query.get("redirect_uri");
    try {
      const clientId = query.get("client_id");
      if (!clientId) throw new OAuthError("invalid_request", "client_id is required.");
      client = await resolveClient(clientId, network);
      // An app's own scheme counts while the declaration still names it, and never from a document.
      const scheme =
        redirectUri && matchesRedirect(client.redirectUris, redirectUri)
          ? appSchemeOf(redirectUri)
          : undefined;
      if (
        scheme === undefined ||
        (scheme !== null && (client.kind !== "registered" || !appSchemes.includes(scheme)))
      )
        throw new OAuthError(
          "invalid_request",
          "redirect_uri is missing or is not one this app registered.",
        );
    } catch (error) {
      // Neither the app nor the address can be trusted yet: the browser is not sent anywhere.
      if (error instanceof OAuthError)
        return errorResponse(
          error.code,
          error.message,
          error.code === "temporarily_unavailable" ? 503 : 400,
        );
      report(error);
      return errorResponse("temporarily_unavailable", "Try again.", 503);
    }
    const state = query.get("state");
    const back = (error: OAuthErrorCode, description: string) => {
      const params = { error, error_description: description, state };
      if (isVouchedFor(client, redirectUri as string))
        return redirectWith(redirectUri as string, params);
      const scheme = appSchemeOf(redirectUri as string);
      const details: RedirectErrorDetails = {
        client: clientViewOf(client),
        error,
        description,
        redirectTo: redirectUrl(redirectUri as string, params),
        redirectHost: hostShownFor(redirectUri as string),
        redirectAppScheme: scheme,
      };
      return declaration.renderRedirectError
        ? declaration.renderRedirectError({ request, ...details })
        : redirectErrorPage(details);
    };
    if (state !== null && state.length > MAX_STATE_LENGTH)
      return back("invalid_request", "state is too long.");
    if (query.get("response_type") !== "code")
      return back("unsupported_response_type", "Only response_type=code is supported.");
    const challenge = query.get("code_challenge") ?? "";
    if (query.get("code_challenge_method") !== "S256" || !CHALLENGE.test(challenge))
      return back(
        "invalid_request",
        "PKCE is required: code_challenge with code_challenge_method=S256.",
      );
    let resource: string;
    let asked: string[];
    try {
      resource = resourceOf(query.getAll("resource"));
      const named = (query.get("scope") ?? "").split(" ").filter(Boolean);
      const unknown = named.filter((scope) => scope !== OFFLINE_ACCESS && !scopes.includes(scope));
      if (unknown.length > 0)
        throw new OAuthError("invalid_scope", `Unknown scope: ${unknown[0]}.`);
      const real = named.filter((scope) => scope !== OFFLINE_ACCESS);
      const withImplied = new Set(real.flatMap((scope) => [scope, ...(implied[scope] ?? [])]));
      asked = real.length > 0 ? scopes.filter((scope) => withImplied.has(scope)) : defaultScopes;
    } catch (error) {
      if (error instanceof OAuthError) return back(error.code, error.message);
      throw error;
    }

    const subject = await declaration.currentSubject(request);
    if (subject === null) {
      // The way back after signing in must fit where an application keeps it.
      if (`${url.pathname}${url.search}`.length > MAX_RETURN_LENGTH)
        return back("invalid_request", "The request is too large.");
      return declaration.redirectToSignIn({ request, returnTo: `${url.pathname}${url.search}` });
    }
    if (!(await declaration.subjectStillActive(subject)))
      return back("access_denied", "This account cannot allow apps.");

    const expiresAt = new Date(now().getTime() + lifetimes.consent);
    const ticket = sealTicket({
      c: client.id,
      r: redirectUri as string,
      s: asked,
      st: state,
      ch: challenge,
      res: resource,
      sub: subject,
      exp: expiresAt.getTime(),
      j: generateToken().slice(0, 22),
    });
    // A long state or redirect_uri must not make a ticket an application cannot carry in its address or schema.
    if (ticket.length > MAX_TICKET_LENGTH)
      return back("invalid_request", "The request is too large.");
    return declaration.renderConsent({
      request,
      subject,
      ticket,
      details: detailsOf(client, redirectUri as string, asked, resource, expiresAt),
    });
  }

  /** What the person is shown of an address: its host, or only the scheme of an app, whose "host" is any text it likes. */
  const hostShownFor = (redirectUri: string): string => {
    const scheme = appSchemeOf(redirectUri);
    return scheme ? `${scheme}://` : new URL(redirectUri).host;
  };

  const detailsOf = (
    client: OAuthClientRecord,
    redirectUri: string,
    asked: string[],
    resource: string,
    expiresAt: Date,
  ): ConsentDetails => {
    const scheme = appSchemeOf(redirectUri);
    return {
      client: clientViewOf(client),
      redirectHost: hostShownFor(redirectUri),
      redirectAppScheme: scheme,
      redirectIsLoopback: !scheme && isLoopbackHost(new URL(redirectUri).hostname),
      scopes: asked,
      resource,
      expiresAt,
    };
  };

  const describe: OAuthServer["describe"] = async ({ ticket, subject }) => {
    const opened = openTicket(ticket, subject);
    const client = opened && (await store.findClient(opened.c));
    return opened && client
      ? detailsOf(client, opened.r, opened.s, opened.res, new Date(opened.exp))
      : null;
  };

  // ---- token endpoint ------------------------------------------------------------------------------------------------------------
  /** The body as text, refusing more than `max` bytes: by the declared length first, and then while reading, since that can lie. */
  async function readText(request: Request, max: number, code: OAuthErrorCode): Promise<string> {
    const tooLarge = new OAuthError(code, "The request is too large.");
    if (Number(request.headers.get("content-length") ?? 0) > max) throw tooLarge;
    const reader = request.body?.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    while (reader) {
      const { done, value } = await reader.read().catch((error: unknown) => {
        // The sender left or broke off: not a failure of this server.
        report(error, "client");
        throw new OAuthError(code, "The request did not arrive whole.");
      });
      if (done) break;
      size += value.byteLength;
      if (size > max) {
        await reader.cancel();
        throw tooLarge;
      }
      chunks.push(value);
    }
    return Buffer.concat(chunks).toString("utf8");
  }

  async function readForm(request: Request): Promise<URLSearchParams> {
    if (!(request.headers.get("content-type") ?? "").includes("application/x-www-form-urlencoded"))
      throw new OAuthError("invalid_request", "Send application/x-www-form-urlencoded.");
    return new URLSearchParams(await readText(request, MAX_FORM_BYTES, "invalid_request"));
  }

  const newToken = (kind: "access" | "refresh", grant: OAuthGrantRecord, at: Date) => {
    const secret = `${prefix}_${kind === "access" ? "at" : "rt"}_${generateToken()}`;
    const lifetime = kind === "access" ? lifetimes.access : lifetimes.refresh;
    const expiresAt = new Date(Math.min(at.getTime() + lifetime, grant.expiresAt.getTime()));
    const record: OAuthTokenRecord = {
      hash: hashToken(secret),
      kind,
      grantId: grant.id,
      expiresAt,
      usedAt: null,
    };
    return { secret, record };
  };

  const tokenAnswer = (
    grant: OAuthGrantRecord,
    access: { secret: string; record: OAuthTokenRecord },
    refresh: { secret: string },
    at: Date,
  ) =>
    jsonResponse({
      access_token: access.secret,
      token_type: "Bearer",
      expires_in: Math.max(
        1,
        Math.floor((access.record.expiresAt.getTime() - at.getTime()) / 1000),
      ),
      refresh_token: refresh.secret,
      scope: grant.scopes.join(" "),
    });

  async function exchangeCode(form: URLSearchParams, network: string): Promise<Response> {
    const client = await resolveClient(form.get("client_id") ?? "", network);
    const code = form.get("code") ?? "";
    if (!code || code.length > 200) throw new OAuthError("invalid_grant", "The code is not valid.");
    const at = now();
    const taken = await store.takeCode(hashToken(code), at);
    if (!taken) throw new OAuthError("invalid_grant", "The code is not valid.");
    if (taken.reused) {
      // Somebody presented a code twice: whatever the first presentation made cannot be trusted.
      if (taken.code.grantId)
        await ended(await store.revokeGrant(taken.code.grantId, at), "code_reuse");
      throw new OAuthError("invalid_grant", "The code was already used.");
    }
    const record = taken.code;
    const verifier = form.get("code_verifier") ?? "";
    const proof = createHash("sha256").update(verifier).digest("base64url");
    if (
      record.expiresAt <= at ||
      record.clientId !== client.id ||
      form.get("redirect_uri") !== record.redirectUri ||
      !VERIFIER.test(verifier) ||
      proof.length !== record.challenge.length ||
      !timingSafeEqual(Buffer.from(proof), Buffer.from(record.challenge))
    )
      throw new OAuthError(
        "invalid_grant",
        "The code, the app, the redirect_uri or the code_verifier do not match.",
      );
    const resource = form.get("resource");
    if (resource !== null && (!URL.canParse(resource) || canonical(resource) !== record.resource))
      throw new OAuthError(
        "invalid_target",
        "The resource is not the one the code was issued for.",
      );
    if (!(await declaration.subjectStillActive(record.subject)))
      throw new OAuthError("invalid_grant", "The account no longer counts.");
    const grant: OAuthGrantRecord = {
      id: crypto.randomUUID(),
      version: 1,
      subject: record.subject,
      clientId: client.id,
      scopes: record.scopes,
      resource: record.resource,
      createdAt: at,
      lastUsedAt: null,
      revokedAt: null,
      expiresAt: new Date(at.getTime() + lifetimes.grant),
    };
    const access = newToken("access", grant, at);
    const refresh = newToken("refresh", grant, at);
    // The app may be gone (a purge came after the code was made): no grant outlives its app.
    if (!(await store.createGrant(grant, [access.record, refresh.record], record.hash))) {
      // The app is still there: the code was presented again meanwhile, so this exchange cannot be trusted either.
      if (await store.findClient(client.id))
        throw new OAuthError("invalid_grant", "The code was already used.");
      throw new OAuthError("invalid_client", "The app could not be verified.");
    }
    const made = await viewOf(grant);
    try {
      await declaration.onGrant?.(made);
    } catch (error) {
      // Not recorded, so not allowed: the grant ends before any token leaves, and the app asks again.
      report(error);
      try {
        await ended(await store.revokeGrant(grant.id, at), "not_recorded");
      } catch (revokeError) {
        // Nothing was handed out yet, but the grant may still stand in the store: that is for a person to see at once.
        report(
          new Error(
            `OAuth grant ${grant.id} could not be recorded and could not be revoked: it must be revoked by hand.`,
            { cause: revokeError },
          ),
        );
      }
      throw new OAuthError("temporarily_unavailable", "Try again.");
    }
    return tokenAnswer(grant, access, refresh, at);
  }

  async function renew(form: URLSearchParams, network: string): Promise<Response> {
    const client = await resolveClient(form.get("client_id") ?? "", network);
    const secret = form.get("refresh_token") ?? "";
    const invalid = new OAuthError("invalid_grant", "The refresh token is not valid.");
    if (!refreshPattern.test(secret)) throw invalid;
    const hash = hashToken(secret);
    const found = await store.findToken(hash);
    if (!found || found.token.kind !== "refresh" || found.grant.clientId !== client.id)
      throw invalid;
    const at = now();
    if (found.grant.revokedAt || found.grant.expiresAt <= at) throw invalid;
    const asked = (form.get("scope") ?? "").split(" ").filter(Boolean);
    if (asked.some((scope) => !found.grant.scopes.includes(scope)))
      throw new OAuthError("invalid_scope", "A refresh cannot widen what the person allowed.");
    const resource = form.get("resource");
    if (
      resource !== null &&
      (!URL.canParse(resource) || canonical(resource) !== found.grant.resource)
    )
      throw new OAuthError("invalid_target", "The resource is not the one the grant is for.");
    if (!(await declaration.subjectStillActive(found.grant.subject))) {
      await ended(await store.revokeGrant(found.grant.id, at), "inactive");
      throw invalid;
    }
    let issued:
      | { access: ReturnType<typeof newToken>; refresh: ReturnType<typeof newToken> }
      | undefined;
    const rotation = await store.rotateRefresh(hash, at, (grant) => {
      issued = { access: newToken("access", grant, at), refresh: newToken("refresh", grant, at) };
      return [issued.access.record, issued.refresh.record];
    });
    if (rotation.status === "reused") {
      // The same refresh token twice: one of the two callers is not the app. Nobody keeps what it made.
      await ended(await store.revokeGrant(rotation.grantId, at), "reuse");
      throw invalid;
    }
    if (rotation.status === "unknown" || !issued) throw invalid;
    return tokenAnswer(rotation.grant, issued.access, issued.refresh, at);
  }

  const guardedForm =
    (handler: (form: URLSearchParams, network: string) => Promise<Response>): OAuthHandler =>
    async (request, server) => {
      const network = networkOf(request, server);
      const wait = await take(`token:${network}`, limits.tokenPerMinute, MINUTE_MS);
      if (wait > 0) return tooMany(wait);
      try {
        return await handler(await readForm(request), network);
      } catch (error) {
        if (error instanceof OAuthError) {
          // RFC 6749 section 5.2: 401 with `WWW-Authenticate` only answers a client that authenticated in the header. Ours are public
          // and send no credentials, so for them it is a 400 like the other errors.
          const isChallenged =
            error.code === "invalid_client" && request.headers.has("authorization");
          return errorResponse(
            error.code,
            error.message,
            isChallenged ? 401 : error.code === "temporarily_unavailable" ? 503 : 400,
            isChallenged ? { "www-authenticate": 'Basic realm="oauth", charset="UTF-8"' } : {},
          );
        }
        report(error);
        return errorResponse("temporarily_unavailable", "Try again.", 503);
      }
    };

  const tokenEndpoint = guardedForm(async (form, network) => {
    const grantType = form.get("grant_type");
    if (grantType === "authorization_code") return exchangeCode(form, network);
    if (grantType === "refresh_token") return renew(form, network);
    throw new OAuthError("unsupported_grant_type", "Use authorization_code or refresh_token.");
  });

  const revokeEndpoint = guardedForm(async (form) => {
    const secret = form.get("token") ?? "";
    // RFC 7009: the answer is the same for a token that does not exist, so nobody learns what is valid.
    if (accessPattern.test(secret) || refreshPattern.test(secret)) {
      const found = await store.findToken(hashToken(secret));
      if (found && found.grant.clientId === form.get("client_id"))
        await ended(await store.revokeGrant(found.grant.id, now()), "client");
    }
    return new Response(null, { status: 200, headers: NO_STORE });
  });

  // ---- registration ------------------------------------------------------------------------------------------------------------
  const registerEndpoint: OAuthHandler = async (request, server) => {
    if (!dynamicPolicy)
      return errorResponse("invalid_request", "Dynamic registration is off.", 404);
    const wait = await take(
      `register:${networkOf(request, server)}`,
      limits.registerPerHour,
      HOUR_MS,
    );
    if (wait > 0) return tooMany(wait);
    try {
      if (!(request.headers.get("content-type") ?? "").includes("application/json"))
        throw new OAuthError("invalid_client_metadata", "Send application/json.");
      const text = await readText(request, MAX_REGISTRATION_BYTES, "invalid_client_metadata");
      let body: ClientMetadataInput;
      try {
        body = JSON.parse(text) as ClientMetadataInput;
      } catch {
        throw new OAuthError("invalid_client_metadata", "The body is not JSON.");
      }
      if (typeof body !== "object" || body === null || Array.isArray(body))
        throw new OAuthError("invalid_client_metadata", "The body must be a JSON object.");
      let metadata: ReturnType<typeof readClientMetadata>;
      try {
        // A client that asks for a secret is given a public client: RFC 7591 lets the server replace what it cannot grant.
        metadata = readClientMetadata(body, { requireNoAuth: false, appSchemes });
      } catch (error) {
        const isRedirect = error instanceof OAuthClientError && /redirect/i.test(error.message);
        throw new OAuthError(
          isRedirect ? "invalid_redirect_uri" : "invalid_client_metadata",
          error instanceof OAuthClientError ? error.message : "The metadata is not valid.",
        );
      }
      const at = now();
      const network = networkOf(request, server);
      const evictBefore = new Date(at.getTime() - EVICT_UNUSED_AFTER_MS);
      // One network cannot hold more than its share: past it, it replaces its own oldest, and when none is old enough it waits.
      const ownLimit = limits.maxUnusedAppsPerNetwork;
      const own = await store.countUnusedRegisteredClients(network);
      if (own >= ownLimit) {
        await store.evictUnusedRegisteredClients(evictBefore, own - ownLimit + 1, network);
        if ((await store.countUnusedRegisteredClients(network)) >= ownLimit) return tooMany(60);
      }
      const total = await store.countUnusedRegisteredClients();
      if (total >= limits.maxRegisteredClients) {
        // Full: make room with the oldest that nobody allowed, then with what is old enough to forget, so a full table cannot
        // lock everybody out for good, and the ones that never came back go first.
        await store.evictUnusedRegisteredClients(
          evictBefore,
          total - limits.maxRegisteredClients + 1,
        );
        if ((await store.countUnusedRegisteredClients()) >= limits.maxRegisteredClients)
          await purge();
        if ((await store.countUnusedRegisteredClients()) >= limits.maxRegisteredClients)
          return errorResponse(
            "temporarily_unavailable",
            "Too many apps are registered: try later.",
            503,
          );
      }
      const client: OAuthClientRecord = {
        id: `client_${generateToken().slice(0, 22)}`,
        kind: "registered",
        ...metadata,
        createdAt: at,
        expiresAt: null,
        network,
      };
      await store.saveClient(client);
      return jsonResponse(
        {
          client_id: client.id,
          client_id_issued_at: Math.floor(at.getTime() / 1000),
          client_name: client.name,
          redirect_uris: client.redirectUris,
          grant_types: ["authorization_code", "refresh_token"],
          response_types: ["code"],
          token_endpoint_auth_method: "none",
          ...(client.uri ? { client_uri: client.uri } : {}),
          ...(client.logoUri ? { logo_uri: client.logoUri } : {}),
        },
        201,
      );
    } catch (error) {
      if (error instanceof OAuthError) return errorResponse(error.code, error.message);
      report(error);
      return errorResponse("temporarily_unavailable", "Try again.", 503);
    }
  };

  // ---- the answer of the person --------------------------------------------------------------------------------------------------
  const decide: OAuthServer["decide"] = async ({ ticket, subject, approve, scopes: allowed }) => {
    const opened = openTicket(ticket, subject);
    if (!opened)
      throw new OAuthError(
        "invalid_request",
        "The consent request is not valid any more: start again from the app.",
      );
    const answered = new OAuthError(
      "invalid_request",
      "The consent request was already answered: start again from the app.",
    );
    if (!approve) {
      if (!(await store.claimTicket(opened.j, new Date(opened.exp)))) throw answered;
      return { redirectTo: redirectUrl(opened.r, { error: "access_denied", state: opened.st }) };
    }
    const granted = [...new Set(allowed ?? opened.s)];
    if (granted.length === 0 || granted.some((scope) => !opened.s.includes(scope)))
      throw new OAuthError(
        "invalid_scope",
        "Allow at least one of the scopes the app asked for, and none beyond them.",
      );
    if (!(await declaration.subjectStillActive(subject)))
      throw new OAuthError("access_denied", "This account cannot allow apps.");
    if (!(await store.claimTicket(opened.j, new Date(opened.exp)))) throw answered;
    const secret = generateToken();
    await store.insertCode({
      hash: hashToken(secret),
      clientId: opened.c,
      subject,
      redirectUri: opened.r,
      scopes: scopes.filter((scope) => granted.includes(scope)),
      resource: opened.res,
      challenge: opened.ch,
      expiresAt: new Date(now().getTime() + lifetimes.code),
      usedAt: null,
      grantId: null,
    });
    return { redirectTo: redirectUrl(opened.r, { code: secret, state: opened.st }) };
  };

  // ---- verifying a token ---------------------------------------------------------------------------------------------------------
  const verifyAccessToken: OAuthServer["verifyAccessToken"] = async (input, options) => {
    const secret = typeof input === "string" ? input : bearerOf(input);
    if (!secret || !accessPattern.test(secret)) return null;
    const found = await store.findToken(hashToken(secret));
    if (!found || found.token.kind !== "access") return null;
    const at = now();
    const { grant } = found;
    if (found.token.expiresAt <= at || grant.revokedAt || grant.expiresAt <= at) return null;
    // The audience: a token made for one resource opens no other.
    const wanted = options?.resource ? canonical(options.resource) : null;
    if (wanted ? grant.resource !== wanted : !resources.includes(grant.resource)) return null;
    if (!(await declaration.subjectStillActive(grant.subject))) return null;
    if (!grant.lastUsedAt || at.getTime() - grant.lastUsedAt.getTime() > HOUR_MS) {
      const used = await store.touchGrant(grant.id, at);
      if (used) {
        const view = await viewOf(used);
        await tell(() => declaration.onUse?.(view));
      }
    }
    return {
      subject: grant.subject,
      scopes: grant.scopes,
      grantId: grant.id,
      clientId: grant.clientId,
    };
  };

  const purge = () => purgeOAuth(store, { now: now(), registeredClientDays });

  const documentRoutes = Object.fromEntries(
    [
      ["/.well-known/oauth-authorization-server", authorizationServerMetadata],
      ...resources.map(
        (resource) =>
          [metadataPathOf(resource), () => protectedResourceMetadata(resource)] as const,
      ),
      ["/.well-known/oauth-protected-resource", () => protectedResourceMetadata()],
    ].map(([path, build]) => [
      path as string,
      { GET: async () => publicJson((build as () => unknown)()) },
    ]),
  );

  return {
    routes: {
      ...documentRoutes,
      [paths.authorize]: {
        GET: async (request, server) => {
          try {
            return unframed(await authorize(request, server));
          } catch (error) {
            report(error);
            return unframed(errorResponse("temporarily_unavailable", "Try again.", 503));
          }
        },
      },
      [paths.token]: { POST: tokenEndpoint },
      [paths.revoke]: { POST: revokeEndpoint },
      ...(dynamicPolicy ? { [paths.register]: { POST: registerEndpoint } } : {}),
    },
    challengeScope: scopes.join(" "),
    resourceMetadataUrl: (resource) => `${issuer}${metadataPathOf(resourceName(resource))}`,
    authorizationServerMetadata,
    protectedResourceMetadata,
    describe,
    decide,
    verifyAccessToken,
    async listGrants(subject) {
      return Promise.all((await store.listGrants(subject, now())).map(viewOf));
    },
    async revokeGrant(subject, grantId) {
      return ended(await store.revokeGrant(grantId, now(), subject), "person");
    },
    async revokeAllOf(subject, reason = "inactive") {
      const revoked = await store.revokeGrantsOf(subject, now());
      return Promise.all(revoked.map(async (grant) => (await ended(grant, reason)) as OAuthGrant));
    },
    purge,
  };
}

export {
  createMemoryOAuthStore,
  type OAuthClientRecord,
  type OAuthCodeRecord,
  type OAuthGrantRecord,
  type OAuthRotation,
  type OAuthStore,
  type OAuthTokenRecord,
} from "./oauth-store.ts";
export type { MetadataFetching } from "./oauth-client.ts";

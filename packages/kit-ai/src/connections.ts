import type { FallbackEvent } from "./fallback.ts";
import type { SubscriptionConnection } from "./subscription-pool.ts";
import type { Pricing } from "./pricing.ts";
import { createModelRouter, type ModelRouter, type ModelTarget } from "./router.ts";
import {
  AiProviderError,
  type AiProvider,
  type CallOptions,
  type CompletionRequest,
  type CompletionResult,
} from "./types.ts";

export * from "./subscription-pool.ts";

// One provider may answer through more than one connection: the key of an API, paid per use, or a subscription already paid for.
// The app keeps the credentials and lets a person choose which connection answers for each route of its own; here live the pieces
// every app repeats: a subscription that costs zero in the ledger, the device sign-in of an OAuth provider, the refresh of its
// credential, and the routes that join the two connections.

export const AUTH_METHODS = ["api", "subscription"] as const;
export type AuthMethod = (typeof AUTH_METHODS)[number];

/**
 * Answers of a subscription do not add to the cost of the month: the ledger sees zero, and the tokens still count. A `close`
 * of the provider is kept; what else it has beyond `AiProvider` is added by whoever wraps it.
 */
export function coveredProvider(provider: SubscriptionConnection): SubscriptionConnection {
  const close = provider.close;
  return {
    defaultModel: provider.defaultModel,
    isCovered: true,
    ...(provider.pricing ? { pricing: provider.pricing } : {}),
    ...(close ? { close: () => close.call(provider) } : {}),
    async complete(request: CompletionRequest, call?: CallOptions): Promise<CompletionResult> {
      try {
        return { ...(await provider.complete(request, call)), costMicros: 0 };
      } catch (error) {
        if (error instanceof AiProviderError && error.spent) error.spent.costMicros = 0;
        throw error;
      }
    },
  };
}

export interface AuthRoute {
  /** The model, as the provider names it, on either connection. */
  model: string;
  /** Which connection answers first. */
  auth: AuthMethod;
}

export interface AuthRouterOptions<Route extends string> {
  /** At most one per method: the API key connection and the subscription connection. */
  connections: Partial<Record<AuthMethod, AiProvider>>;
  /**
   * For each route of the app (for example "fast" and "strong"), the model and the chosen connection. When the chosen one is not
   * configured, the other answers with the same model; when it is configured, only it answers unless `fallbackToOther` is on.
   */
  routes: Record<Route, AuthRoute>;
  defaultRoute: Route;
  pricing?: Pricing;
  /** When true, a failure of the chosen connection moves to the other when nothing was charged. Off: choosing separates what is charged. */
  fallbackToOther?: boolean;
  /** Answers of the subscription connection are covered. Default true. */
  subscriptionCovered?: boolean;
  cooldownMs?: number;
  onFallback?: (event: FallbackEvent) => void;
}

/** One provider behind its two possible connections, answering each route by the connection chosen for it. */
export function createAuthRouter<Route extends string>(
  options: AuthRouterOptions<Route>,
): ModelRouter {
  const providers: Partial<Record<AuthMethod, AiProvider>> = {};
  for (const auth of AUTH_METHODS) {
    const provider = options.connections[auth];
    if (!provider) continue;
    providers[auth] =
      auth === "subscription" && (options.subscriptionCovered ?? true)
        ? coveredProvider(provider)
        : provider;
  }
  const routes = {} as Record<Route, readonly ModelTarget<AuthMethod>[]>;
  for (const [route, chosen] of Object.entries<AuthRoute>(options.routes)) {
    const other: AuthMethod = chosen.auth === "subscription" ? "api" : "subscription";
    const preferred = providers[chosen.auth];
    const alternative = providers[other];
    const targets: ModelTarget<AuthMethod>[] = [];
    if (preferred) targets.push({ provider: chosen.auth, model: chosen.model });
    if (alternative && (options.fallbackToOther || !preferred))
      targets.push({ provider: other, model: chosen.model });
    if (targets.length === 0)
      throw new AiProviderError("not_configured", `route "${route}": no connection is set`);
    routes[route as Route] = targets;
  }
  return createModelRouter({
    providers: providers as Record<AuthMethod, AiProvider>,
    routes,
    defaultRoute: options.defaultRoute,
    ...(options.pricing ? { pricing: options.pricing } : {}),
    ...(options.cooldownMs === undefined ? {} : { cooldownMs: options.cooldownMs }),
    ...(options.onFallback ? { onFallback: options.onFallback } : {}),
  });
}

/** What the service sends beside the tokens and a provider needs, such as the workspace the person chose. */
export type CredentialExtra = Readonly<Record<string, string | number | boolean>>;

export interface OAuthCredential {
  accessToken: string;
  refreshToken: string | null;
  /** Epoch milliseconds, or null when the service does not say when it ends. */
  expiresAt: number | null;
  /** The `credentialFields` the service sent. */
  extra?: CredentialExtra;
}

export interface DeviceAuthorization {
  deviceCode: string;
  userCode: string;
  /** Where the person approves the sign-in; carries the code when the service gives a complete address. */
  verificationUrl: string;
  intervalMs: number;
  expiresAt: number;
}

export type DeviceAuthorizationPoll =
  | { status: "pending"; intervalMs?: number | undefined }
  | { status: "slow_down"; intervalMs: number }
  | { status: "authorized"; credential: OAuthCredential }
  | { status: "expired" }
  | { status: "denied" };

export interface DeviceAuthOptions {
  /** Device authorization endpoint (RFC 8628). */
  authorizationUrl: string;
  /** Token endpoint, used to poll the device code and to refresh the credential. */
  tokenUrl: string;
  clientId: string;
  scopes?: readonly string[];
  /** Extra fields of the authorization request, such as `supports_org_scope: true`. */
  authorizationFields?: Record<string, string | boolean>;
  /** How the fields are sent. Default `form`, which is what RFC 8628 asks for. */
  body?: "form" | "json";
  /** Headers of your own on every request, a user agent for one. */
  headers?: Record<string, string>;
  /** Fields of the token answer to keep in `OAuthCredential.extra`. */
  credentialFields?: readonly string[];
  fetch?: typeof fetch;
  timeoutMs?: number;
  now?: () => number;
}

export interface DeviceAuth {
  start(): Promise<DeviceAuthorization>;
  poll(deviceCode: string): Promise<DeviceAuthorizationPoll>;
  /** `previous` keeps the `extra` fields an answer leaves out. Fails with `refused` or `unavailable` only. */
  refresh(refreshToken: string, previous?: OAuthCredential): Promise<OAuthCredential>;
}

const record = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};

const credentialOf = (
  payload: unknown,
  previousRefresh: string | null,
  now: number,
  fields: readonly string[] = [],
  previousExtra?: CredentialExtra,
): OAuthCredential | null => {
  const root = record(payload);
  const accessToken = typeof root.access_token === "string" ? root.access_token : null;
  if (!accessToken) return null;
  const seconds = typeof root.expires_in === "number" ? root.expires_in : null;
  const extra = { ...previousExtra };
  for (const field of fields) {
    const value = root[field];
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean")
      extra[field] = value;
  }
  return {
    accessToken,
    refreshToken: typeof root.refresh_token === "string" ? root.refresh_token : previousRefresh,
    expiresAt: seconds === null ? null : now + seconds * 1000,
    ...(Object.keys(extra).length > 0 ? { extra } : {}),
  };
};

/** An address a person can be sent to: nothing that would run in the page that links it. */
const webAddress = (address: string, base: string): string | null => {
  if (!URL.canParse(address, base)) return null;
  const { protocol, href } = new URL(address, base);
  return protocol === "https:" || protocol === "http:" ? href : null;
};

/** The device sign-in of an OAuth provider (RFC 8628) and the refresh of what it gives. No SDK and no token of its own. */
export function createDeviceAuth(options: DeviceAuthOptions): DeviceAuth {
  const send = options.fetch ?? fetch;
  const timeoutMs = options.timeoutMs ?? 15_000;
  const now = options.now ?? Date.now;

  const isJson = options.body === "json";
  const post = async (url: string, fields: Record<string, string | boolean>): Promise<Response> => {
    const timeout = AbortSignal.timeout(timeoutMs);
    try {
      return await send(url, {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": isJson ? "application/json" : "application/x-www-form-urlencoded",
          ...options.headers,
        },
        body: isJson
          ? JSON.stringify(fields)
          : new URLSearchParams(
              Object.entries(fields).map(([name, value]): [string, string] => [
                name,
                String(value),
              ]),
            ).toString(),
        signal: timeout,
      });
    } catch (error) {
      const aborted =
        error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
      throw new AiProviderError(
        aborted ? "timeout" : "unavailable",
        aborted ? "authorization timeout" : "authorization unreachable",
        { cause: error },
      );
    }
  };

  const jsonOf = async (response: Response): Promise<Record<string, unknown>> => {
    try {
      return record(await response.json());
    } catch {
      // Without the parser's error as the cause: it can quote the body, which may hold a token.
      throw new AiProviderError("invalid_response", "authorization body");
    }
  };

  return {
    async start(): Promise<DeviceAuthorization> {
      const response = await post(options.authorizationUrl, {
        client_id: options.clientId,
        ...(options.scopes?.length ? { scope: options.scopes.join(" ") } : {}),
        ...options.authorizationFields,
      });
      const payload = await jsonOf(response);
      if (!response.ok)
        throw new AiProviderError(
          response.status === 400 ? "model_unknown" : "unavailable",
          `device authorization ${response.status}`,
        );
      const deviceCode = typeof payload.device_code === "string" ? payload.device_code : null;
      const userCode = typeof payload.user_code === "string" ? payload.user_code : null;
      const rawUrl =
        typeof payload.verification_uri_complete === "string"
          ? payload.verification_uri_complete
          : typeof payload.verification_uri === "string"
            ? payload.verification_uri
            : null;
      if (!deviceCode || !userCode || !rawUrl)
        throw new AiProviderError("invalid_response", "device authorization missing fields");
      const verificationUrl = webAddress(rawUrl, options.authorizationUrl);
      if (!verificationUrl)
        throw new AiProviderError("invalid_response", "device authorization address");
      const expiresIn = typeof payload.expires_in === "number" ? payload.expires_in : 600;
      const interval = typeof payload.interval === "number" ? payload.interval : 5;
      return {
        deviceCode,
        userCode,
        verificationUrl,
        intervalMs: interval * 1000,
        expiresAt: now() + expiresIn * 1000,
      };
    },

    async poll(deviceCode: string): Promise<DeviceAuthorizationPoll> {
      const response = await post(options.tokenUrl, {
        grant_type: "urn:ietf:params:oauth:grant-type:device_code",
        device_code: deviceCode,
        client_id: options.clientId,
      });
      // Before the body: a server that is busy or down answers with a page, and the person may still approve.
      const { status } = response;
      if (status === 408 || status >= 500) return { status: "pending" };
      const payload = response.ok
        ? await jsonOf(response)
        : await jsonOf(response).catch((): Record<string, unknown> => ({}));
      const credential = credentialOf(payload, null, now(), options.credentialFields);
      if (response.ok && credential) return { status: "authorized", credential };
      const error = typeof payload.error === "string" ? payload.error : null;
      if (error === "authorization_pending") return { status: "pending" };
      if (error === "slow_down") {
        const interval = typeof payload.interval === "number" ? payload.interval : 10;
        return { status: "slow_down", intervalMs: interval * 1000 };
      }
      // Too many requests, said with no word to slow down by: the next poll may pass.
      if (status === 429) return { status: "pending" };
      if (error === "expired_token") return { status: "expired" };
      if (error === "access_denied") return { status: "denied" };
      // Anything else the service says no with is final.
      if (!response.ok || error)
        throw new AiProviderError("refused", `device authorization ${response.status}`);
      throw new AiProviderError("invalid_response", "device token answer");
    },

    async refresh(refreshToken: string, previous?: OAuthCredential): Promise<OAuthCredential> {
      // A refresh charges nothing: whatever goes wrong, another connection may answer.
      let response: Response;
      let payload: Record<string, unknown> = {};
      try {
        response = await post(options.tokenUrl, {
          grant_type: "refresh_token",
          refresh_token: refreshToken,
          client_id: options.clientId,
        });
        if (response.ok) payload = await jsonOf(response);
      } catch (error) {
        throw new AiProviderError("unavailable", "token refresh failed", { cause: error });
      }
      const credential = credentialOf(
        payload,
        refreshToken,
        now(),
        options.credentialFields,
        previous?.extra,
      );
      if (credential) return credential;
      const isRefused =
        [400, 401, 403].includes(response.status) || typeof payload.error === "string";
      throw new AiProviderError(
        isRefused ? "refused" : "unavailable",
        `token refresh ${response.status}`,
      );
    },
  };
}

export interface SubscriptionConnectionOptions {
  credential: OAuthCredential;
  /** Trades a refresh token for a new credential. */
  refresh: (refreshToken: string) => Promise<OAuthCredential>;
  /** Provider for one access token. Called once for each credential; a new one is made after a refresh. */
  providerFor: (accessToken: string, extra: CredentialExtra) => AiProvider;
  /** Persists a refreshed credential. A failure is reported and the call goes on with the new credential in memory. */
  save?: (credential: OAuthCredential) => Promise<void>;
  /** How early before the expiry a new access token is taken. Default 60 seconds. */
  refreshBeforeMs?: number;
  /** Answers are covered by the subscription. Default true. */
  covered?: boolean;
  now?: () => number;
  onSaveError?: (error: unknown) => void;
}

/** An OAuth subscription kept fresh: refreshes near expiry or after a refusal, once per call, and only when nothing was charged. */
export function createSubscriptionProvider(options: SubscriptionConnectionOptions): AiProvider {
  let credential = options.credential;
  const connect = () => options.providerFor(credential.accessToken, credential.extra ?? {});
  let inner = connect();
  let refreshing: Promise<boolean> | null = null;
  const now = options.now ?? Date.now;
  const refreshBeforeMs = options.refreshBeforeMs ?? 60_000;

  const ensureFresh = (force: boolean): Promise<boolean> => {
    const expiresAt = credential.expiresAt;
    const needs = force || (expiresAt !== null && expiresAt - now() <= refreshBeforeMs);
    if (!needs) return Promise.resolve(false);
    const refreshToken = credential.refreshToken;
    if (!refreshToken) {
      return force
        ? Promise.reject(
            new AiProviderError("refused", "subscription credential cannot be refreshed"),
          )
        : Promise.resolve(false);
    }
    if (!refreshing) {
      refreshing = options
        .refresh(refreshToken)
        .then(async (next) => {
          const extra = { ...credential.extra, ...next.extra };
          credential = {
            ...next,
            refreshToken: next.refreshToken ?? refreshToken,
            ...(Object.keys(extra).length > 0 ? { extra } : {}),
          };
          inner = connect();
          if (options.save) {
            try {
              await options.save(credential);
            } catch (error) {
              options.onSaveError?.(error);
            }
          }
          return true;
        })
        .finally(() => {
          refreshing = null;
        });
    }
    return refreshing;
  };

  const base: AiProvider = {
    isCovered: true,
    get defaultModel() {
      return inner.defaultModel;
    },
    async complete(request: CompletionRequest, call: CallOptions = {}) {
      const refreshed = await ensureFresh(false);
      try {
        return await inner.complete(request, call);
      } catch (error) {
        if (error instanceof AiProviderError && error.code === "refused" && !refreshed) {
          await ensureFresh(true);
          return inner.complete(request, call);
        }
        throw error;
      }
    },
  };
  return (options.covered ?? true) ? coveredProvider(base) : base;
}

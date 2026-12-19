/** Minimal HubSpot client on top of `fetch`: deadline, status errors, retry on 429. */
const DEFAULT_BASE_URL = "https://api.hubapi.com";
const MIN_RETRY_DELAY_MS = 1_000;
const DEFAULT_RETRY_DELAY_MS = 5_000;
const MAX_RETRY_DELAY_MS = 5 * 60_000;
/** Repeats allowed after a 429 before the 429 itself is raised. */
export const DEFAULT_MAX_429_RETRIES = 5;

/** Per-call options of a `HubspotRequest`; each overrides the client default. */
export type HubspotRequestOptions = {
  /** Deadline of each call, retries included one by one. Default: no deadline. */
  timeoutMs?: number;
  /** Wait and repeat on 429. `false` fails at once with status 429. Default: `true`. */
  retryOn429?: boolean;
  /** Most repeats after a 429; the next 429 is raised as an error. Default: the client `maxRetries` (5). */
  maxRetries?: number;
};

/**
 * Sends one HubSpot API call and resolves with the parsed JSON body (or text,
 * or `undefined` when empty). Rejects with a `HubspotError` on a non-2xx status.
 */
export type HubspotRequest = (
  method: string,
  path: string,
  data?: unknown,
  options?: HubspotRequestOptions,
) => Promise<unknown>;

/** Configuration of `createHubspotClient`. */
export type HubspotClientConfig = {
  /**
   * HubSpot private app token, sent only as a bearer header to the base URL
   * origin. Never logged. When missing or blank, each call fails with code
   * `HUBSPOT_TOKEN_MISSING`.
   */
  token: string | undefined;
  /** Fetch implementation. Default: `globalThis.fetch`. */
  fetch?: typeof fetch;
  /** Base URL of the API; absolute paths on another origin are refused. Default: `https://api.hubapi.com`. */
  baseUrl?: string;
  /** Default of `maxRetries` for every call. Default: 5. */
  maxRetries?: number;
  /** Injectable wait, for tests. Default: `setTimeout`. */
  sleep?: (ms: number) => Promise<void>;
  /** Injectable clock (for a `Retry-After` given as a date), for tests. Default: `Date.now`. */
  now?: () => number;
};

/** Error raised by the HubSpot client. */
export type HubspotError = Error & {
  /** HTTP status of the answer, when there was one. */
  status?: number;
  /** Parsed body of the failed answer. */
  response?: unknown;
  /** Same as `response`, kept for callers that read `details`. */
  details?: unknown;
  /** `true` on 401 and 403: configuration problem, repeating changes nothing. */
  fatal?: boolean;
  /** `HUBSPOT_TOKEN_MISSING`, `HUBSPOT_TIMEOUT` or `HUBSPOT_FOREIGN_HOST`, when it applies. */
  code?: string;
};

type HeadersLike =
  | { get?: (name: string) => string | null }
  | Record<string, unknown>
  | null
  | undefined;

function getHeader(headers: HeadersLike, name: string): string | null {
  if (!headers) return null;
  if (typeof (headers as { get?: unknown }).get === "function") {
    const value = (headers as { get: (name: string) => string | null }).get(name);
    if (value != null) return value;
  }
  const record = headers as Record<string, unknown>;
  const value = record[name.toLowerCase()] ?? record[name];
  return value == null ? null : String(value);
}

/** `Retry-After` as seconds or as a date, in milliseconds; `null` when absent or invalid. */
export function parseRetryAfterMs(value: unknown, now: number = Date.now()): number | null {
  if (value == null) return null;
  const raw = Array.isArray(value) ? String(value[0] ?? "") : String(value).trim();
  if (!raw) return null;

  const seconds = Number(raw);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;

  const retryAt = Date.parse(raw);
  return Number.isFinite(retryAt) ? Math.max(0, retryAt - now) : null;
}

/** How long to wait before repeating after a 429. */
export function getHubspot429DelayMs(
  response: { headers?: HeadersLike } | undefined,
  attempt: number,
  now: number = Date.now(),
): number {
  const retryAfterMs = parseRetryAfterMs(getHeader(response?.headers, "Retry-After"), now);
  if (retryAfterMs != null) return Math.max(MIN_RETRY_DELAY_MS, retryAfterMs);
  return Math.min(MAX_RETRY_DELAY_MS, DEFAULT_RETRY_DELAY_MS * 2 ** attempt);
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function hubspotError(message: string, extra: Partial<HubspotError> = {}): HubspotError {
  return Object.assign(new Error(message), extra);
}

async function readBody(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text) return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

/**
 * Relative paths go to the base URL. An absolute URL is accepted only on the
 * same origin: the bearer token never leaves for another host.
 */
function resolveUrl(baseUrl: string, path: string): string {
  if (!/^([a-z][a-z0-9+.-]*:)?\/\//i.test(path)) return `${baseUrl}${path}`;
  let sameOrigin = false;
  try {
    sameOrigin = new URL(path, baseUrl).origin === new URL(baseUrl).origin;
  } catch {
    // Unparseable: refused below.
  }
  if (!sameOrigin) {
    throw hubspotError("HubSpot request refused: URL is on another host", {
      code: "HUBSPOT_FOREIGN_HOST",
    });
  }
  return new URL(path, baseUrl).href;
}

/**
 * Creates a minimal HubSpot client on top of `fetch`: per-call deadline,
 * status errors and wait-and-retry on 429. The token never leaves for another host.
 *
 * @example
 * const client = createHubspotClient({ token: process.env.HUBSPOT_TOKEN })
 * const deal = await client.request('get', '/crm/v3/objects/deals/123', undefined, {
 *   timeoutMs: 10_000
 * })
 */
export function createHubspotClient(config: HubspotClientConfig): {
  request: HubspotRequest;
} {
  const doFetch = config.fetch ?? globalThis.fetch;
  const baseUrl = config.baseUrl ?? DEFAULT_BASE_URL;
  const wait = config.sleep ?? defaultSleep;
  const clock = config.now ?? Date.now;

  async function request(
    method: string,
    path: string,
    data?: unknown,
    options: HubspotRequestOptions = {},
  ): Promise<unknown> {
    const token = String(config.token ?? "").trim();
    if (!token) {
      throw hubspotError("HubSpot API token is not configured", {
        status: 500,
        code: "HUBSPOT_TOKEN_MISSING",
      });
    }
    const url = resolveUrl(baseUrl, path);
    const retryOn429 = options.retryOn429 !== false;
    const maxRetries = Math.max(
      0,
      options.maxRetries ?? config.maxRetries ?? DEFAULT_MAX_429_RETRIES,
    );
    let attempt = 0;

    while (true) {
      const controller = new AbortController();
      const timer =
        options.timeoutMs === undefined
          ? undefined
          : setTimeout(() => controller.abort(), options.timeoutMs);
      let response: Response;
      let body: unknown;
      try {
        response = await doFetch(url, {
          method: method.toUpperCase(),
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
          ...(data === undefined ? {} : { body: JSON.stringify(data) }),
          signal: controller.signal,
        });
        body = await readBody(response);
      } catch (error) {
        if (controller.signal.aborted) {
          throw hubspotError(`HubSpot request timed out after ${options.timeoutMs} ms`, {
            code: "HUBSPOT_TIMEOUT",
          });
        }
        throw error;
      } finally {
        if (timer !== undefined) clearTimeout(timer);
      }

      if (response.status === 429 && retryOn429 && attempt < maxRetries) {
        await wait(getHubspot429DelayMs(response, attempt, clock()));
        attempt += 1;
        continue;
      }

      if (response.status < 200 || response.status >= 300) {
        const message =
          (body as { message?: unknown } | undefined)?.message ||
          `HubSpot API request failed with status ${response.status}`;
        throw hubspotError(String(message), {
          status: response.status,
          response: body,
          details: body,
          ...(response.status === 401 || response.status === 403 ? { fatal: true } : {}),
        });
      }

      return body;
    }
  }

  return { request };
}

/**
 * Captures `fetch` calls: wraps the global function, reports every call to
 * `onRequest` and gives the caller back exactly what the original returned or
 * threw. Never changes behavior, never throws, and can add correlation
 * headers to calls that go to the owner's own API.
 */
import { withLazyBody, type AuditedRequest } from "../core/index.ts";
import type { CallTiming } from "./device/types.ts";

/** Options of the opt-in correlation headers that link a browser call to its server line. */
export type CorrelationOptions = {
  /** Session id sent in the session header; set by `startBrowserAudit`. */
  sessionId: string;
  /** Only calls for which this returns true carry the headers (never third parties). */
  isOwnUrl: (url: URL) => boolean;
  /** Name of the session header. Default: `X-Audit-Session`. */
  sessionHeader?: string;
  /** Name of the request id header. Default: `X-Request-Id`. */
  requestHeader?: string;
  /** Creates the id sent in the request header. Default: a short random id. */
  createRequestId?: () => string;
};

/** Options of `installFetchCapture`. */
export type FetchCaptureOptions = {
  /** Receives each call: method, path (no query), status and time; bodies are only read lazily for field names. */
  onRequest: (request: AuditedRequest) => void;
  /** Calls to these URLs are passed through untouched and never reported (the audit itself). Default: none ignored. */
  ignoreUrl?: (url: string) => boolean;
  /** Receives the timing of each finished call (path, times, status); used by the device health summary. Default: none. */
  onCall?: ((call: CallTiming) => void) | undefined;
  /** Adds correlation headers to calls to the owner's own API. Default: none. */
  correlation?: CorrelationOptions | undefined;
  /** Object whose `fetch` is wrapped. Default: the global object. */
  host?: { fetch: typeof fetch };
  /** Clock in ms. Default: `Date.now`. */
  now?: () => number;
  /** Base used to resolve relative URLs. Default: the page location. */
  baseUrl?: string;
};

/** Default name of the header that carries the audit session id. */
export const DEFAULT_SESSION_HEADER = "X-Audit-Session";
/** Default name of the header that carries the request id. */
export const DEFAULT_REQUEST_HEADER = "X-Request-Id";

/** Property of the wrapper that holds the untouched `fetch`, so the audit can send without being captured. */
export const ORIGINAL_FETCH = Symbol.for("@tropicalhub/audit.originalFetch");

/** Returns the `fetch` that is not captured: the original behind the wrapper, or `fetch` itself when there is none. */
export function uncapturedFetch(
  host: { fetch: typeof fetch } = globalThis as unknown as {
    fetch: typeof fetch;
  },
): typeof fetch {
  const current = host.fetch as typeof fetch & {
    [ORIGINAL_FETCH]?: typeof fetch;
  };
  return (current[ORIGINAL_FETCH] ?? current).bind(host) as typeof fetch;
}

let requestCounter = 0;

function defaultRequestId(): string {
  requestCounter += 1;
  const random = Math.random().toString(36).slice(2, 8);
  return `${Date.now().toString(36)}${requestCounter.toString(36)}${random}`;
}

function urlOf(input: unknown): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return String((input as { url?: unknown } | null)?.url ?? "");
}

function methodOf(input: unknown, init: RequestInit | undefined): string {
  return String(init?.method ?? (input as { method?: unknown } | null)?.method ?? "GET");
}

/** The path (no query, no hash) of a possibly relative URL. */
export function pathOf(url: string, baseUrl?: string): string {
  try {
    return new URL(url, baseUrl ?? "http://localhost").pathname;
  } catch {
    return url;
  }
}

/** JSON body as an object, so that only its keys are looked at. */
export function parseJsonBody(body: unknown): unknown {
  if (typeof body !== "string") return undefined;
  try {
    return JSON.parse(body) as unknown;
  } catch {
    return undefined;
  }
}

/** Wraps the global `fetch` to report each call to `onRequest` without changing what the caller sees; returns the function that restores the original. */
export function installFetchCapture(options: FetchCaptureOptions): () => void {
  const host = options.host ?? (globalThis as unknown as { fetch: typeof fetch });
  const original = host.fetch;
  if (typeof original !== "function") return () => undefined;
  const now = options.now ?? (() => Date.now());
  const baseUrl =
    options.baseUrl ?? (globalThis as { location?: { href?: string } }).location?.href;

  function withCorrelation(
    input: Parameters<typeof fetch>[0],
    init: RequestInit | undefined,
    requestId: string,
  ): [Parameters<typeof fetch>[0], RequestInit | undefined] {
    const correlation = options.correlation;
    if (!correlation) return [input, init];
    try {
      const url = new URL(urlOf(input), baseUrl ?? "http://localhost");
      if (!correlation.isOwnUrl(url)) return [input, init];
      const headers = new Headers(
        init?.headers ?? (input instanceof Request ? input.headers : undefined),
      );
      headers.set(correlation.sessionHeader ?? DEFAULT_SESSION_HEADER, correlation.sessionId);
      headers.set(correlation.requestHeader ?? DEFAULT_REQUEST_HEADER, requestId);
      return [input, { ...init, headers }];
    } catch {
      return [input, init];
    }
  }

  const wrapped = function (
    this: unknown,
    input: Parameters<typeof fetch>[0],
    init?: RequestInit,
  ): Promise<Response> {
    // The audit must never make the application's own call fail.
    let url: string;
    let startedAt: number;
    let requestId: string;
    let finalInput: Parameters<typeof fetch>[0];
    let finalInit: RequestInit | undefined;
    try {
      url = urlOf(input);
      if (options.ignoreUrl?.(url)) return original.call(host, input, init);
      startedAt = now();
      requestId = (options.correlation?.createRequestId ?? defaultRequestId)();
      [finalInput, finalInit] = withCorrelation(input, init, requestId);
    } catch {
      return original.call(host, input, init);
    }
    const report = (status: number, failure?: string) => {
      try {
        options.onCall?.({
          method: methodOf(input, init),
          path: pathOf(url, baseUrl),
          url,
          status,
          startedAt,
          endedAt: now(),
        });
      } catch {
        // Measuring never bothers the call.
      }
      try {
        options.onRequest(
          withLazyBody(
            {
              method: methodOf(input, init),
              path: pathOf(url, baseUrl),
              status,
              ms: now() - startedAt,
              failure,
              ...(options.correlation ? { requestId } : {}),
            },
            () => parseJsonBody(init?.body),
          ),
        );
      } catch {
        // Auditing never bothers the call.
      }
    };
    return original.call(host, finalInput, finalInit).then(
      (response) => {
        report(response.status);
        return response;
      },
      (error: unknown) => {
        report(0, error instanceof Error ? error.message : String(error));
        throw error;
      },
    );
  };
  Object.defineProperty(wrapped, ORIGINAL_FETCH, { value: original });
  host.fetch = wrapped as typeof fetch;

  return () => {
    if (host.fetch === wrapped) host.fetch = original;
  };
}

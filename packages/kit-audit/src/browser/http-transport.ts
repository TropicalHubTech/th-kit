/**
 * HTTP transport of the browser. The destination stores the record; this is
 * only the way there.
 *
 * It uses the plain global `fetch`, the one behind the capture (never an app client that lights an
 * activity indicator or is itself audited): the audit must not show up for
 * the user nor record itself.
 */
import { uncapturedFetch } from "./fetch-capture.ts";
import {
  AUDIT_TIMING,
  classifyHttpStatus,
  type AuditBatch,
  type AuditSendResult,
  type AuditTransport,
} from "../core/index.ts";

/** A value, or a function (sync or async) evaluated at every send. */
export type MaybeAsync<T> = T | (() => T | Promise<T>);

/** Options of `createHttpTransport`. */
export type HttpTransportOptions = {
  /**
   * Full URL of the route, or a function (sync or async) evaluated at every send, so it can follow the current object or carry a fresh token in the query (the only credential `sendBeacon` can carry).
   * An empty URL gives up the send. If the function throws or rejects the send is retried later.
   * On the `sendBeacon` path only a sync function is possible: an async one makes the beacon give up and the keepalive `fetch` takes over.
   */
  url: MaybeAsync<string>;
  /** Function used to send. Default: the uncaptured global `fetch`, so the audit never records itself. */
  fetcher?: typeof fetch;
  /**
   * Extra headers on the normal (non-keepalive) send, e.g. an API key: an object, or a function (sync or async) evaluated at every send.
   * Never sent on the end-of-page path (keepalive and `sendBeacon` have no headers; use a dynamic `url` there). Default: none.
   * If the function throws or rejects the send is retried later.
   */
  headers?: MaybeAsync<Record<string, string>>;
  /** Time in ms before a send is aborted. Default: the core send timeout. */
  sendTimeoutMs?: number;
};

/**
 * Creates the browser transport that POSTs each batch as JSON (and uses `sendBeacon` when the tab closes).
 *
 * @example
 * ```ts
 * const transport = createHttpTransport({
 *   url: '/api/audit',
 *   headers: { 'x-api-key': apiKey }
 * })
 * ```
 */
export function createHttpTransport(options: HttpTransportOptions): AuditTransport {
  const resolveUrl = () => (typeof options.url === "function" ? options.url() : options.url);
  const resolveHeaders = async (): Promise<Record<string, string>> =>
    (typeof options.headers === "function" ? await options.headers() : options.headers) ?? {};
  // Resolved per call, and past the capture wrapper, so the audit never records itself.
  const fetcher = options.fetcher ?? ((...args) => uncapturedFetch()(...args));
  const timeoutMs = options.sendTimeoutMs ?? AUDIT_TIMING.sendTimeoutMs;

  async function send(
    batch: AuditBatch,
    sendOptions: { keepalive?: boolean } = {},
  ): Promise<AuditSendResult> {
    // Credentials never reach a log: nothing below writes the URL or headers.
    let url: string;
    let extraHeaders: Record<string, string>;
    try {
      url = await resolveUrl();
      if (!url) return { ok: false, retry: false, fatal: true };
      extraHeaders = sendOptions.keepalive ? {} : await resolveHeaders();
    } catch {
      return { ok: false, retry: true };
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetcher(url, {
        method: "POST",
        headers: {
          Accept: "application/json",
          // text/plain avoids a preflight on the end-of-life keepalive path
          // (the destination reads the JSON from either type, as for the beacon).
          "Content-Type": sendOptions.keepalive ? "text/plain;charset=UTF-8" : "application/json",
          ...extraHeaders,
        },
        body: JSON.stringify(batch),
        signal: controller.signal,
        ...(sendOptions.keepalive ? { keepalive: true } : {}),
      });
      return classifyHttpStatus(response.status);
    } catch {
      return { ok: false, retry: true };
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Delivery with the tab closing: a plain `fetch` is cancelled with the
   * page. The beacon goes as `text/plain` because the browser refuses a
   * `application/json` beacon to another origin; the destination accepts the
   * JSON in this body.
   */
  function beacon(batch: AuditBatch): boolean {
    try {
      const url = resolveUrl();
      // An async URL cannot be awaited while the page closes: give up.
      if (typeof url !== "string") {
        void Promise.resolve(url).catch(() => {});
        return false;
      }
      if (!url) return false;
      const sendBeacon = globalThis.navigator?.sendBeacon;
      if (typeof sendBeacon !== "function") return false;
      return sendBeacon.call(
        globalThis.navigator,
        url,
        new Blob([JSON.stringify(batch)], { type: "text/plain;charset=UTF-8" }),
      );
    } catch {
      return false;
    }
  }

  return { send, beacon };
}

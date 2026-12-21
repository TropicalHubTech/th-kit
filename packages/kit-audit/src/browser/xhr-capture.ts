/**
 * Captures `XMLHttpRequest` calls (libraries that still use it). Wraps
 * `open` and `send` on the prototype; never changes what the caller sees.
 */
import { parseJsonBody, pathOf } from "./fetch-capture.ts";
import { withLazyBody, type AuditedRequest } from "../core/index.ts";
import type { CallTiming } from "./device/types.ts";

type XhrLike = {
  addEventListener: (type: string, listener: () => void) => void;
  status: number;
  open: (...args: unknown[]) => unknown;
  send: (body?: unknown) => unknown;
};

/** Options of `installXhrCapture`. */
export type XhrCaptureOptions = {
  /** Receives each call: method, path (no query), status and time; bodies are only read lazily for field names. */
  onRequest: (request: AuditedRequest) => void;
  /** Calls to these URLs are passed through untouched and never reported (the audit itself). Default: none ignored. */
  ignoreUrl?: (url: string) => boolean;
  /** Receives the timing of each finished call (path, times, status); used by the device health summary. Default: none. */
  onCall?: ((call: CallTiming) => void) | undefined;
  /** The XHR constructor to patch. Default: the global one. */
  xhr?: { prototype: XhrLike };
  /** Clock in ms. Default: `Date.now`. */
  now?: () => number;
  /** Base used to resolve relative URLs. Default: the page location. */
  baseUrl?: string;
};

type Meta = { method: string; url: string };

/** Patches `XMLHttpRequest.prototype.open` and `send` to report each call to `onRequest`; returns the function that restores them. */
export function installXhrCapture(options: XhrCaptureOptions): () => void {
  const Ctor =
    options.xhr ??
    (globalThis as unknown as { XMLHttpRequest?: { prototype: XhrLike } }).XMLHttpRequest;
  if (!Ctor) return () => undefined;
  const proto = Ctor.prototype;
  const originalOpen = proto.open;
  const originalSend = proto.send;
  const now = options.now ?? (() => Date.now());
  const baseUrl =
    options.baseUrl ?? (globalThis as { location?: { href?: string } }).location?.href;
  const metas = new WeakMap<object, Meta>();

  /** An `ignoreUrl` that throws leaves the call unaudited, never undone. */
  const isIgnored = (url: string): boolean => {
    try {
      return options.ignoreUrl?.(url) === true;
    } catch {
      return true;
    }
  };

  const open = function (this: XhrLike, ...args: unknown[]) {
    try {
      metas.set(this, {
        method: String(args[0] ?? "GET"),
        url: String(args[1] ?? ""),
      });
    } catch {
      // Never bother the call.
    }
    return originalOpen.apply(this, args);
  };
  const send = function (this: XhrLike, body?: unknown) {
    const meta = metas.get(this);
    if (meta && !isIgnored(meta.url)) {
      const startedAt = now();
      let failure: string | undefined;
      let reported = false;
      const report = () => {
        if (reported) return;
        reported = true;
        try {
          options.onCall?.({
            method: meta.method,
            path: pathOf(meta.url, baseUrl),
            url: meta.url,
            status: failure ? 0 : this.status,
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
                method: meta.method,
                path: pathOf(meta.url, baseUrl),
                status: failure ? 0 : this.status,
                ms: now() - startedAt,
                failure,
              },
              () => parseJsonBody(body),
            ),
          );
        } catch {
          // Auditing never bothers the call.
        }
      };
      try {
        this.addEventListener("error", () => {
          failure = "network error";
        });
        this.addEventListener("timeout", () => {
          failure = "timeout";
        });
        this.addEventListener("abort", () => {
          failure = "aborted";
        });
        this.addEventListener("loadend", report);
      } catch {
        // Never bother the call.
      }
    }
    return originalSend.call(this, body);
  };
  proto.open = open;
  proto.send = send;

  return () => {
    if (proto.open === open) proto.open = originalOpen;
    if (proto.send === send) proto.send = originalSend;
  };
}

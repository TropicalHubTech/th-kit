/**
 * What the browser knows and the rest of the page does not: clicks,
 * JavaScript errors, tab in the background, connection drops and page close.
 *
 * Everything enters through `target`, so tests use a fake `EventTarget`.
 */
import {
  clipAuditText,
  maskOpaqueSegments,
  type AuditKind,
  type TextSanitizer,
} from "../core/index.ts";
import { describeClick, type ClickOptions } from "./click.ts";
import type { BrowserLocale } from "./locale.ts";

type Listener = (event: Event) => void;

/** The slice of an event target the taps use; a real `window` or a test fake satisfies it. */
export type TapTarget = {
  addEventListener: (type: string, listener: Listener, capture?: boolean) => void;
  removeEventListener: (type: string, listener: Listener, capture?: boolean) => void;
};

/** Options of `installAuditTaps`. */
export type AuditTapsOptions = {
  /** Writes one line to the audit. */
  record: (kind: AuditKind, text: string) => void;
  /** Called when the page will vanish or went to the background, so buffered lines are delivered. */
  finalize: (options?: { force?: boolean }) => void;
  /** Sentences used for every line the taps write. */
  locale: BrowserLocale;
  /** Event target for window events. Default: the global object. */
  window?: TapTarget;
  /** Event target for document events (clicks, visibility). Default: the global `document`. */
  document?: (TapTarget & { visibilityState?: string }) | undefined;
  /** Clock in ms, used to merge repeated errors. Default: `Date.now`. */
  now?: () => number;
  /** Controls matching this selector are never recorded as clicks. Default: none ignored. */
  ignoreSelector?: ClickOptions["ignoreSelector"];
  /** Rewrites click names before they are recorded; never receives field content. Default: the name as is. */
  redactName?: ClickOptions["redactName"];
  /** Redacts every recorded text before it is cut. Default: no redaction at this level. */
  sanitizeText?: TextSanitizer | undefined;
  /** Opt-in: scripts, images and stylesheets that fail to load (path only, no query). Default: false. */
  resources?: boolean;
  /** Counts each script error, unhandled rejection and resource failure as it happens (before repeats are merged); used by the device health summary. Default: none. */
  onError?: (kind: "js" | "rejection" | "resource") => void;
  /** Base used to resolve relative resource URLs. Default: the page location. */
  baseUrl?: string;
};

type ResourceKind = "script" | "image" | "stylesheet";

type ResourceElement = {
  tagName?: string;
  src?: string;
  href?: string;
  rel?: string;
  getAttribute?: (name: string) => string | null;
};

/** What failed to load, or `null` when the event is not a resource failure. */
function resourceOf(target: unknown): { kind: ResourceKind; url: string } | null {
  const element = target as ResourceElement | null;
  const tag = String(element?.tagName ?? "").toUpperCase();
  const attr = (name: string) => element?.getAttribute?.(name) ?? "";
  if (tag === "SCRIPT") return { kind: "script", url: attr("src") };
  if (tag === "IMG") return { kind: "image", url: attr("src") };
  if (tag === "LINK" && /stylesheet/i.test(attr("rel"))) {
    return { kind: "stylesheet", url: attr("href") };
  }
  return null;
}

/** `file.js:12` from a long URL. */
function shortLocation(filename: unknown, line: unknown): string {
  const file =
    String(filename ?? "")
      .split("/")
      .pop()
      ?.split("?")[0] ?? "";
  return file ? ` (${file}${line ? `:${line}` : ""})` : "";
}

/** Path only: no origin, no query, no hash; opaque segments and personal data masked. */
function resourcePath(url: string, options: AuditTapsOptions): string {
  let path: string;
  try {
    path = new URL(
      url,
      options.baseUrl ??
        (globalThis as { location?: { href?: string } }).location?.href ??
        "http://localhost",
    ).pathname;
  } catch {
    path = url.split(/[?#]/)[0] ?? "";
  }
  path = maskOpaqueSegments(path);
  if (!options.sanitizeText) return path;
  try {
    return options.sanitizeText(path);
  } catch {
    return ":opaque";
  }
}

const ERROR_REPEAT_MS = 5_000;
const MAX_TRACKED_ERRORS = 50;

/** Installs the browser listeners (clicks, JS errors, rejections, connection, visibility, page close); returns the function that removes them all. */
export function installAuditTaps(options: AuditTapsOptions): () => void {
  const { locale } = options;
  const win = options.window ?? (globalThis as unknown as TapTarget);
  const doc =
    "document" in options
      ? options.document
      : (globalThis.document as unknown as AuditTapsOptions["document"]);
  const now = options.now ?? (() => Date.now());
  const removers: Array<() => void> = [];
  const lastError = new Map<string, number>();

  function listen(
    target: TapTarget | undefined,
    type: string,
    listener: Listener,
    capture = false,
  ) {
    // A host with no event target (server rendering) records nothing, quietly.
    if (typeof target?.addEventListener !== "function") return;
    target.addEventListener(type, listener, capture);
    removers.push(() => target.removeEventListener(type, listener, capture));
  }

  /** Same text within a few seconds is recorded once (a storm becomes one line). */
  function recordOnce(kind: AuditKind, text: string): void {
    const at = now();
    const previous = lastError.get(text);
    if (previous !== undefined && at - previous < ERROR_REPEAT_MS) return;
    lastError.set(text, at);
    // Distinct messages must not pile up for the whole session.
    if (lastError.size > MAX_TRACKED_ERRORS) {
      lastError.delete(lastError.keys().next().value!);
    }
    options.record(kind, text);
  }

  const countError = (kind: "js" | "rejection" | "resource"): void => {
    try {
      options.onError?.(kind);
    } catch {
      // Counting never bothers the page.
    }
  };

  function recordError(text: string): void {
    recordOnce("error", text);
  }

  // Capture phase: a component's `stopPropagation` does not hide the click.
  listen(
    doc,
    "click",
    (event) => {
      try {
        const text = describeClick(event.target, {
          locale,
          ignoreSelector: options.ignoreSelector,
          redactName: options.redactName,
          sanitizeText: options.sanitizeText,
        });
        if (text) options.record("click", text);
      } catch {
        // Auditing never throws into the page's listener.
      }
    },
    true,
  );
  listen(win, "error", (event) => {
    const error = event as ErrorEvent;
    // Harmless browser notice, not a failure anyone could report.
    if (/ResizeObserver loop/i.test(error.message ?? "")) return;
    countError("js");
    recordError(
      locale.jsError(
        clipAuditText(error.message || locale.noMessage, 200, options.sanitizeText),
        shortLocation(error.filename, error.lineno),
      ),
    );
  });
  if (options.resources || options.onError) {
    // Resource errors do not bubble: only the capture phase sees them.
    listen(
      win,
      "error",
      (event) => {
        try {
          const resource = resourceOf(event.target);
          if (!resource || !resource.url || /^(?:data|blob):/i.test(resource.url)) {
            return;
          }
          countError("resource");
          if (!options.resources) return;
          const path = resourcePath(resource.url, options);
          const text = locale.resourceFailed(resource.kind, path);
          recordOnce(resource.kind === "script" ? "error" : "warn", text);
        } catch {
          // Auditing never throws into the page's listener.
        }
      },
      true,
    );
  }
  listen(win, "unhandledrejection", (event) => {
    countError("rejection");
    const reason = (event as PromiseRejectionEvent).reason as
      | { message?: unknown }
      | string
      | undefined;
    const message = typeof reason === "string" ? reason : String(reason?.message ?? reason ?? "");
    recordError(
      locale.unhandledRejection(
        clipAuditText(message || locale.noMessage, 200, options.sanitizeText),
      ),
    );
  });
  listen(win, "offline", () => options.record("warn", locale.offline));
  listen(win, "online", () => options.record("info", locale.online));
  listen(doc, "visibilitychange", () => {
    if (doc?.visibilityState === "hidden") {
      options.record("info", locale.backgrounded);
      options.finalize();
    } else {
      options.record("info", locale.foregrounded);
    }
  });
  listen(win, "pagehide", () => {
    options.record("info", locale.leftScreen);
    options.finalize({ force: true });
  });

  return () => {
    for (const remove of removers) remove();
  };
}

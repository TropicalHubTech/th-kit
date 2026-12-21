/**
 * Navigation inside a single-page app: `pushState`, `replaceState`, back and
 * forward. Only the path is recorded: the query and the hash can carry data.
 */
import { recordablePath, type RequestDescribeOptions, type AuditKind } from "../core/index.ts";
import type { BrowserLocale } from "./locale.ts";
import type { TapTarget } from "./taps.ts";

type HistoryLike = {
  pushState: (...args: unknown[]) => unknown;
  replaceState: (...args: unknown[]) => unknown;
};

type LocationLike = { pathname: string };

/** Options of `installNavigationTap`. `maskOpaquePaths` and `sanitizeText` clean the path as in the request lines. */
export type NavigationOptions = Pick<RequestDescribeOptions, "maskOpaquePaths" | "sanitizeText"> & {
  /** Writes one line to the audit; receives only the path, never the query or hash. */
  record: (kind: AuditKind, text: string) => void;
  /** Sentences used for the navigation line. */
  locale: BrowserLocale;
  /** Window-like host to patch. Default: the global one. */
  window?: (TapTarget & { location: LocationLike; history: HistoryLike }) | undefined;
};

/** Records single-page navigations (path only) by wrapping `pushState` and `replaceState` and listening to `popstate`; returns the function that undoes it. */
export function installNavigationTap(options: NavigationOptions): () => void {
  const win = options.window ?? (globalThis as unknown as NonNullable<NavigationOptions["window"]>);
  if (!win?.history || !win.location) return () => undefined;

  const { history } = win;
  const original = {
    pushState: history.pushState,
    replaceState: history.replaceState,
  };

  const note = () => {
    try {
      options.record(
        "nav",
        options.locale.navigated(recordablePath(win.location.pathname, options)),
      );
    } catch {
      // Never bother the app.
    }
  };

  const wrapped: Partial<HistoryLike> = {};
  function wrap(name: "pushState" | "replaceState") {
    const previous = original[name];
    const replacement = function (this: unknown, ...args: unknown[]) {
      const result = previous.apply(this ?? history, args);
      note();
      return result;
    };
    wrapped[name] = replacement;
    history[name] = replacement;
  }
  wrap("pushState");
  wrap("replaceState");
  win.addEventListener("popstate", note);

  return () => {
    // Restore only if nobody wrapped on top of us.
    if (history.pushState === wrapped.pushState) {
      history.pushState = original.pushState;
    }
    if (history.replaceState === wrapped.replaceState) {
      history.replaceState = original.replaceState;
    }
    win.removeEventListener("popstate", note);
  };
}

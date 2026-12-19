/** Session identity and the "opened the screen" line. */
import { clipAuditText } from "../core/index.ts";
import type { BrowserLocale } from "./locale.ts";

/** Generates a random session id: `sess-` (or `prefix-`) plus 14 characters, which fits what a destination validating ids accepts. */
export function generateSessionId(prefix = "sess"): string {
  const cryptoApi = globalThis.crypto;
  const token =
    cryptoApi && typeof cryptoApi.randomUUID === "function"
      ? cryptoApi.randomUUID().replace(/-/g, "").slice(0, 14)
      : `${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`.slice(0, 14);
  return `${prefix}-${token}`;
}

/** Shortens a user agent to a label such as `Chrome 141 · Linux`, without the whole text and without machine data. */
export function shortUserAgent(userAgent: string, unknown = "browser"): string {
  // Edge and Opera also say "Chrome/" (and everyone says "Safari/"): the most
  // specific token wins, not the leftmost one.
  const names: Record<string, string> = { Edg: "Edge", OPR: "Opera" };
  let token = "";
  let version = "";
  for (const candidate of ["Edg", "OPR", "Firefox", "Chrome", "Safari"]) {
    const found = new RegExp(`${candidate}/(\\d+)`).exec(userAgent);
    if (found) {
      token = candidate;
      version = found[1]!;
      break;
    }
  }
  const name = token ? (names[token] ?? token) : unknown;
  const system = /Windows|Mac OS X|Linux|Android|iPhone|iPad/.exec(userAgent);
  return `${name}${version ? ` ${version}` : ""}${system ? ` · ${system[0]}` : ""}`;
}

/** Facts written on the "opened the screen" line. */
export type SessionOpenInfo = {
  /** A phrase about what is open ("deal 123"); empty when there is none. */
  subject?: string;
  /** Window size as `1366x650`. */
  screen: string;
  /** Pixels per point and font: the same screen measures differently by preference. Omitted when unknown. */
  uiScale?: number | undefined;
  /** Raw user agent; only a short browser and system label is recorded. Omitted when unknown. */
  userAgent?: string | undefined;
};

/** Builds the text of the "opened the screen" line from `info`, in the given locale. */
export function describeSessionOpen(info: SessionOpenInfo, locale: BrowserLocale): string {
  return clipAuditText(
    locale.sessionOpened({
      subject: info.subject ?? "",
      screen: info.screen,
      uiScale: info.uiScale,
      userAgent: info.userAgent ? shortUserAgent(info.userAgent, locale.unknownBrowser) : "",
    }),
  );
}

/** Returns the current window size as `1366x650` (`0x0` outside a browser). */
export function screenSize(): string {
  return `${Math.round(globalThis.innerWidth || 0)}x${Math.round(globalThis.innerHeight || 0)}`;
}

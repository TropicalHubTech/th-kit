/**
 * Initial load: one structured `health` line (`phase=load`) with the
 * navigation timing (DNS, TCP, TLS, first byte, download, parse,
 * DOMContentLoaded, load, transferred against decoded size, cache hit) and the
 * resources grouped by type with the 3 slowest (path only, never the query).
 * Written once, after the load.
 */
import { formatLoadLine, sanitizeResourceName, type LoadSummary } from "../../core/index.ts";
import { finite, listen, whenIdle, type PerfEntry } from "./env.ts";
import type { GroupInstaller } from "./types.ts";

const SLOWEST = 3;

function positive(from: PerfEntry, to: string, since: string): number | undefined {
  const end = finite(from[to]);
  const start = finite(from[since]);
  if (end === undefined || start === undefined || end <= 0) return undefined;
  return Math.max(0, Math.round(end - start));
}

/** Timing members of the navigation entry; a member the browser does not report is left out. */
export function navigationLoad(entry: PerfEntry): LoadSummary {
  const connectEnd = finite(entry["connectEnd"]);
  const secure = finite(entry["secureConnectionStart"]);
  const tls = secure && connectEnd ? Math.max(0, Math.round(connectEnd - secure)) : 0;
  const tcp = positive(entry, "connectEnd", "connectStart");
  const responseStart = finite(entry["responseStart"]);
  const transferred = finite(entry["transferSize"]);
  const decoded = finite(entry["decodedBodySize"]);
  const found: LoadSummary = {};
  const set = <K extends keyof LoadSummary>(key: K, value: LoadSummary[K] | undefined): void => {
    if (value !== undefined) found[key] = value;
  };
  set("dns_ms", positive(entry, "domainLookupEnd", "domainLookupStart"));
  set("tcp_ms", tcp === undefined ? undefined : Math.max(0, tcp - tls));
  set("tls_ms", tls);
  set("ttfb_ms", responseStart && responseStart > 0 ? Math.round(responseStart) : undefined);
  set("dl_ms", positive(entry, "responseEnd", "responseStart"));
  set("parse_ms", positive(entry, "domInteractive", "responseEnd"));
  set("dcl_ms", positive(entry, "domContentLoadedEventEnd", "startTime"));
  set("load_ms", positive(entry, "loadEventEnd", "startTime"));
  set("xfer_kb", transferred === undefined ? undefined : Math.round(transferred / 1024));
  set("dec_kb", decoded === undefined ? undefined : Math.round(decoded / 1024));
  if (transferred === 0 && decoded !== undefined && decoded > 0) {
    found.cache_hit = true;
  }
  return found;
}

type Bucket = { n: number; ms: number };

/** Resource kind for the summary: scripts, stylesheets and API calls; everything else is left out. */
export function resourceKind(entry: PerfEntry): "js" | "css" | "api" | undefined {
  const type = String(entry["initiatorType"] ?? "");
  const name = String(entry.name ?? "");
  if (type === "fetch" || type === "xmlhttprequest") return "api";
  if (type === "script" || /\.m?js(?:[?#]|$)/.test(name)) return "js";
  if (type === "css" || /\.css(?:[?#]|$)/.test(name)) return "css";
  return undefined;
}

/** Count and time by type, and the slowest scripts and style sheets (name without host or query; API calls only count). */
export function resourceLoad(entries: PerfEntry[]): LoadSummary {
  const buckets: Record<"js" | "css" | "api", Bucket> = {
    js: { n: 0, ms: 0 },
    css: { n: 0, ms: 0 },
    api: { n: 0, ms: 0 },
  };
  const slow: Array<{ name: string; ms: number }> = [];
  for (const entry of entries) {
    const kind = resourceKind(entry);
    const ms = finite(entry.duration);
    if (!kind || ms === undefined) continue;
    buckets[kind].n += 1;
    buckets[kind].ms += ms;
    // API paths carry ids and names: they are counted, never listed by name.
    if (kind === "api") continue;
    const name = sanitizeResourceName(entry.name, { maxChars: 18 });
    if (name) slow.push({ name, ms });
  }
  const found: LoadSummary = {};
  if (buckets.js.n > 0) {
    found.jsN = buckets.js.n;
    found.jsMs = Math.round(buckets.js.ms);
  }
  if (buckets.css.n > 0) {
    found.cssN = buckets.css.n;
    found.cssMs = Math.round(buckets.css.ms);
  }
  if (buckets.api.n > 0) {
    found.apiN = buckets.api.n;
    found.apiMs = Math.round(buckets.api.ms);
  }
  const ranked = slow
    .sort((a, b) => b.ms - a.ms || a.name.localeCompare(b.name))
    .slice(0, SLOWEST)
    .map((item) => ({ name: item.name, ms: Math.round(item.ms) }));
  if (ranked.length > 0) found.slowTop = ranked;
  return found;
}

/** Writes the initial-load line once, when the page has loaded. */
export const installNavigation: GroupInstaller = (ctx) => {
  const { env, guard, record, collectLocale } = ctx;
  let stopped = false;
  let cancelIdle: (() => void) | undefined;
  const removers: Array<() => void> = [];

  const write = (): void => {
    // The initial load is the past of the page: without consent from the start of the page it is not collected.
    if (stopped || ctx.since > 0) return;
    guard(() => {
      const perf = env.performance;
      const navigation = perf?.getEntriesByType?.("navigation")?.[0];
      const resources = perf?.getEntriesByType?.("resource");
      const load: LoadSummary = {
        ...(navigation ? navigationLoad(navigation) : {}),
        ...(resources && resources.length > 0 ? resourceLoad(resources) : {}),
      };
      if (Object.keys(load).length > 0) {
        record("health", formatLoadLine(load, collectLocale.loadTiming));
      }
    });
  };
  const afterLoad = (): void => {
    // `loadEventEnd` is only filled once the load event handlers return.
    const handle = env.setTimer(() => {
      cancelIdle = whenIdle(env, write, 5_000);
    }, 500);
    removers.push(() => env.clearTimer(handle));
  };
  if (env.document?.readyState === "complete") afterLoad();
  else removers.push(listen(env.window, "load", afterLoad));
  return {
    stop() {
      stopped = true;
      cancelIdle?.();
      removers.forEach((remove) => remove());
    },
  };
};

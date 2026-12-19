/** Size budget: what leaves a health summary, and in which order, when the line does not fit. */
import { HEALTH_FIELDS, encodePairs, joinLine, type HealthSummary } from "./schema.ts";

/** Characters of a health line (sentence and pairs) that the format promises never to exceed. */
export const HEALTH_LINE_MAX_CHARS = 300;

/**
 * Fields in the order they are removed when the line is too long: the first
 * entry is the least valuable. Whatever is not listed is never removed
 * (window, version, verdict, long task time, INP p75, fps, TTFB, RTT, server and
 * device p50, probe, rows, heap peak and trend, errors).
 */
export const HEALTH_DROP_ORDER: ReadonlyArray<keyof HealthSummary> = [
  "lcpEl",
  "lcpPh",
  "domDepth",
  "fcp_ms",
  "cls_milli",
  "bg_n",
  "frz_n",
  "thrSus",
  "vis_s",
  "hid_s",
  "batt_pct",
  "chg",
  "psaveSus",
  "save",
  "uaMemOther_mb",
  "uaMemPage_mb",
  "memPress",
  "reports",
  "reports_n",
  "netChg_n",
  "resErr_n",
  "loaf_n",
  "loafMax_ms",
  "ltP50_ms",
  "inp50_ms",
  "inp95_ms",
  "heapAvg_mb",
  "heapLim_mb",
  "uaMem_mb",
  "api50_ms",
  "api_n",
  "calls_n",
  "self_ms",
  "worstTgt",
  "worstEv",
  "worstEv_ms",
  "lcp_ms",
  "heapHeadroom_pct",
  "down_mbps",
  "slowFr_pct",
  "frozen_n",
  "recUntil_s",
  "probeN",
  "cpuPressSer_pct",
  "cpuPress",
  "dev95_ms",
  "srv95_ms",
  "dom_n",
  "ltMax_ms",
  "loafTop",
  "actions",
  "rec",
  "online",
  "api95_ms",
  "net",
  "bnConf_pct",
];

/** Options of `degradeHealthSummary`. */
export type DegradeOptions = {
  /** Sentence that opens the line (its length counts). Default: empty. */
  sentence?: string;
  /** Largest line, in characters. Default: `HEALTH_LINE_MAX_CHARS`. */
  maxChars?: number;
  /** Value written in `degraded` when something is removed. Default: `size`. */
  reason?: "size" | "buffer";
};

/**
 * Removes the least valuable fields, in `HEALTH_DROP_ORDER`, until the line
 * fits `maxChars`, and marks `degraded=<reason>`. Returns a copy; the input is
 * untouched, and a summary that already fits comes back unchanged (no mark).
 *
 * @example
 * degradeHealthSummary(summary, { sentence: 'saúde', maxChars: 120 })
 */
export function degradeHealthSummary(
  summary: HealthSummary,
  options: DegradeOptions = {},
): HealthSummary {
  const sentence = options.sentence ?? "";
  const maxChars = options.maxChars ?? HEALTH_LINE_MAX_CHARS;
  const reason = options.reason ?? "size";
  const length = (value: HealthSummary): number =>
    joinLine(sentence, encodePairs(value, HEALTH_FIELDS)).length;
  if (length(summary) <= maxChars) return summary;
  const out: HealthSummary = { ...summary, degraded: reason };
  for (const key of HEALTH_DROP_ORDER) {
    if (length(out) <= maxChars) break;
    delete out[key];
  }
  if (length(out) <= maxChars) return out;
  // Last resort: values of absurd size (9 digits) are saturated, never the keys.
  for (const digits of HARD_CAP_DIGITS) {
    if (length(out) <= maxChars) break;
    const cap = 10 ** digits - 1;
    for (const key of Object.keys(out) as Array<keyof HealthSummary>) {
      const value = out[key];
      if (key !== "t0" && key !== "secs" && typeof value === "number" && value > cap) {
        (out as Record<string, unknown>)[key] = cap;
      }
    }
  }
  return out;
}

/** Digits the hard cut allows, tried from the roomiest to the tightest. */
const HARD_CAP_DIGITS = [7, 6, 5, 4] as const;

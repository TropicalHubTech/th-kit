/** The three lines: pure functions that write a profile, a benchmark or a summary as event text and read it back. */
import type { DeviceHealthLocale } from "../locale.ts";
import { HEALTH_LINE_MAX_CHARS, degradeHealthSummary, type DegradeOptions } from "./degrade.ts";
import {
  BENCH_FIELDS,
  compactCollection,
  DEVICE_FIELDS,
  HEALTH_FIELDS,
  LOAD_FIELDS,
  MORE_FIELDS,
  decodePairs,
  encodePairs,
  joinLine,
  type BenchResult,
  type DeviceProfile,
  type FieldSpec,
  type HealthMore,
  type HealthSummary,
  type LoadSummary,
} from "./schema.ts";

/** Characters of a device line the format promises never to exceed. */
export const DEVICE_LINE_MAX_CHARS = 300;

/** Device keys in the order they are removed when the line is too long (least valuable first): the list of what the browser did not offer goes first. */
const DEVICE_DROP_ORDER: ReadonlyArray<keyof DeviceProfile> = [
  "na",
  "ramCap",
  "scheme",
  "rm",
  "forcedColors",
  "contrastMore",
  "reducedTransparency",
  "depth",
  "mon",
  "saveData",
  "discarded",
  "psave",
  "bits",
  "arch",
  "usage",
  "quota",
  "lang",
  "tz",
  "vpH",
  "scrH",
  "brv",
];

/** Keys the cut never takes before everything else is gone: they prove what was and was not collected. */
const DEVICE_PROTECTED: ReadonlyArray<keyof DeviceProfile> = ["consent", "coleta", "rec"];

/** Options of `formatDeviceLine`. */
export type DeviceLineOptions = {
  /** Largest line in characters. Default: `DEVICE_LINE_MAX_CHARS`. */
  maxChars?: number;
};

/**
 * Writes the device profile as event text: the locale sentence and `key=value`
 * pairs. Absent fields are omitted. If the line is longer than `maxChars`,
 * low-value keys are removed in a fixed order.
 *
 * @example
 * formatDeviceLine({ cpu: 8, ram_gb: 8 }, deviceHealthPtBR) // 'perfil do dispositivo cpu=8 ram_gb=8'
 */
export function formatDeviceLine(
  profile: DeviceProfile,
  locale: DeviceHealthLocale,
  options: DeviceLineOptions = {},
): string {
  const maxChars = options.maxChars ?? DEVICE_LINE_MAX_CHARS;
  const pairs = encodePairs(
    profile.coleta ? { ...profile, coleta: compactCollection(profile.coleta) } : profile,
    DEVICE_FIELDS,
  );
  const fits = (): boolean => joinLine(locale.device, pairs).length <= maxChars;
  for (const key of DEVICE_DROP_ORDER) {
    if (fits()) break;
    pairs.delete(key);
  }
  // Still too long: whole pairs leave from the end, the policy last.
  for (const key of [...pairs.keys()].reverse()) {
    if (fits()) break;
    if (!DEVICE_PROTECTED.includes(key as keyof DeviceProfile)) pairs.delete(key);
  }
  for (const key of [...DEVICE_PROTECTED].reverse()) {
    if (fits()) break;
    pairs.delete(key);
  }
  return joinLine(locale.device, pairs);
}

/** Writes the benchmark as event text. */
export function formatBenchLine(result: BenchResult, locale: DeviceHealthLocale): string {
  return joinLine(locale.bench, encodePairs(result, BENCH_FIELDS));
}

/**
 * Writes the per-minute summary as event text, degrading it with
 * `degradeHealthSummary` so the line never exceeds `maxChars` (default 300).
 * Pass `maxChars: Infinity` to write everything.
 */
export function formatHealthLine(
  summary: HealthSummary,
  locale: DeviceHealthLocale,
  options: Omit<DegradeOptions, "sentence"> = {},
): string {
  const fitted = degradeHealthSummary(summary, {
    ...options,
    maxChars: options.maxChars ?? HEALTH_LINE_MAX_CHARS,
    sentence: locale.health,
  });
  return joinLine(locale.health, encodePairs(fitted, HEALTH_FIELDS));
}

/** Fields that move to the continuation line, before anything is dropped, when a minute does not fit in one line: the named actions and the heaviest scripts. */
const MORE_KEYS = ["loafTop", "actions"] as const;

/**
 * Writes the per-minute summary as one or two `health` lines, never longer
 * than `maxChars` (default 300) each. When everything fits it is one line,
 * exactly as `formatHealthLine`. When it does not, the named actions (`actions`)
 * and the heaviest scripts (`loafTop`) leave to a second line marked
 * `phase=more` with the same `t0`, so they are not lost; only if the first
 * line is still too long are its least valuable fields dropped
 * (`degraded=size`). `parseHealthMoreLine` and `mergeHealthMore` put the
 * window back together; a reader that ignores the second line sees a window
 * without those two fields.
 */
export function formatHealthLines(
  summary: HealthSummary,
  locale: DeviceHealthLocale,
  options: Omit<DegradeOptions, "sentence" | "reason"> = {},
): string[] {
  const maxChars = options.maxChars ?? HEALTH_LINE_MAX_CHARS;
  const fits = (value: HealthSummary): boolean =>
    joinLine(locale.health, encodePairs(value, HEALTH_FIELDS)).length <= maxChars;
  // Without a window start the continuation could not be matched back: no split, the normal cut applies.
  if (fits(summary) || summary.t0 === undefined) {
    return [formatHealthLine(summary, locale, options)];
  }
  const main: HealthSummary = { ...summary };
  const more: HealthMore = { t0: summary.t0 };
  for (const key of MORE_KEYS) {
    if (main[key] === undefined) continue;
    (more as Record<string, unknown>)[key] = main[key];
    delete main[key];
  }
  const lines = [formatHealthLine(main, locale, options)];
  if (more.loafTop === undefined && more.actions === undefined) return lines;
  const write = (value: HealthMore): string =>
    joinLine(locale.health, encodePairs({ phase: "more", ...value }, MORE_FIELDS));
  // Three scripts and three actions fit with room to spare; this only guards absurd names:
  // drop only what overflows, the least valuable (scripts) first.
  const { loafTop, actions, ...rest } = more;
  const candidates: HealthMore[] = [
    { ...rest, ...(actions === undefined ? {} : { actions }) },
    { ...rest, ...(loafTop === undefined ? {} : { loafTop }) },
    rest,
  ];
  const kept: HealthMore =
    write(more).length <= maxChars
      ? more
      : (candidates.find((candidate) => write(candidate).length <= maxChars) ?? rest);
  if (kept.loafTop !== undefined || kept.actions !== undefined) {
    lines.push(write(kept));
  }
  return lines;
}

/** Characters of the initial-load line the format promises never to exceed. */
export const LOAD_LINE_MAX_CHARS = 300;

/** Load keys removed, in this order, when the line is too long (the slowest resources go first, one by one). Never removed: `phase`, `ttfb_ms`, `load_ms`. */
const LOAD_DROP_ORDER: ReadonlyArray<keyof LoadSummary> = [
  "dec_kb",
  "xfer_kb",
  "parse_ms",
  "dl_ms",
  "cssMs",
  "cssN",
  "dcl_ms",
  "dns_ms",
  "tls_ms",
  "tcp_ms",
  "apiMs",
  "apiN",
];

/**
 * Writes the initial load as a `health` line marked `phase=load`: the sentence
 * and `key=value` pairs, never longer than `maxChars` (default 300). When it
 * is too long the slowest resources and then the least useful keys leave.
 */
export function formatLoadLine(
  load: LoadSummary,
  sentence: string,
  options: { maxChars?: number } = {},
): string {
  const maxChars = options.maxChars ?? LOAD_LINE_MAX_CHARS;
  const write = (value: LoadSummary): string =>
    joinLine(sentence, encodePairs({ phase: "load", ...value }, LOAD_FIELDS));
  const out: LoadSummary = { ...load };
  while (write(out).length > maxChars && (out.slowTop?.length ?? 0) > 0) {
    out.slowTop = (out.slowTop ?? []).slice(0, -1);
    if (out.slowTop.length === 0) delete out.slowTop;
  }
  for (const key of LOAD_DROP_ORDER) {
    if (write(out).length <= maxChars) break;
    delete out[key];
  }
  return write(out);
}

const LOAD_MARK = /(?:^|\s)phase=load(?:\s|$)/;
const MORE_MARK = /(?:^|\s)phase=more(?:\s|$)/;

function parseWith<T>(text: string, fields: Readonly<Record<string, FieldSpec>>): T | null {
  const found = decodePairs(text, fields);
  return Object.keys(found).length === 0 ? null : (found as T);
}

/** Reads a device line; `null` when no known pair is found. Unknown or invalid pairs are skipped; absent means "unavailable". */
export function parseDeviceLine(text: string): DeviceProfile | null {
  return parseWith<DeviceProfile>(text, DEVICE_FIELDS);
}

/** Reads a benchmark line; `null` when no known pair is found. */
export function parseBenchLine(text: string): BenchResult | null {
  return parseWith<BenchResult>(text, BENCH_FIELDS);
}

/** Reads an initial-load line (a `health` line marked `phase=load`); `null` for any other line. */
export function parseLoadLine(text: string): LoadSummary | null {
  if (!LOAD_MARK.test(text)) return null;
  const found = decodePairs(text, LOAD_FIELDS);
  delete found["phase"];
  return Object.keys(found).length === 0 ? null : (found as LoadSummary);
}

/** Reads the continuation of a minute window (a `health` line marked `phase=more`); `null` for any other line or when it has no `t0`. */
export function parseHealthMoreLine(text: string): HealthMore | null {
  if (!MORE_MARK.test(text)) return null;
  const found = decodePairs(text, MORE_FIELDS);
  delete found["phase"];
  return found["t0"] === undefined ? null : (found as HealthMore);
}

/**
 * Puts the continuation lines back into their windows: each `HealthMore` fills
 * `loafTop` and `actions` of the summary with the same `t0` that lacks them.
 * Returns new summaries; continuations without a window are ignored.
 */
export function mergeHealthMore(
  summaries: readonly HealthSummary[],
  more: readonly HealthMore[],
): HealthSummary[] {
  const byWindow = new Map(more.map((item) => [item.t0, item]));
  return summaries.map((summary) => {
    const extra = summary.t0 === undefined ? undefined : byWindow.get(summary.t0);
    if (!extra) return summary;
    const merged: HealthSummary = { ...summary };
    for (const key of MORE_KEYS) {
      if (merged[key] === undefined && extra[key] !== undefined) {
        (merged as Record<string, unknown>)[key] = extra[key];
      }
    }
    return merged;
  });
}

/** Reads a health minute line; `null` when no known pair is found (and for the load and continuation lines). */
export function parseHealthLine(text: string): HealthSummary | null {
  if (LOAD_MARK.test(text) || MORE_MARK.test(text)) return null;
  return parseWith<HealthSummary>(text, HEALTH_FIELDS);
}

/**
 * Schema of the three device telemetry lines. The wire key of a field is also
 * its property name, so a parsed line is already the typed object.
 *
 * A line is a short sentence followed by `key=value` pairs: no whitespace in a
 * value, integers or one decimal, unit in the key (`_ms`, `_mb`, `_pct`).
 */

/** How much the module collects: `full` for a few minutes on demand, `base` otherwise. */
export type RecordingMode = "full" | "base";
/** Letter of the device class: `A` fastest, `D` slowest. */
export type DeviceClassLetter = "A" | "B" | "C" | "D";
/** Kind of graphics adapter, reduced from the renderer text. */
export type GpuClass = "integrated" | "discrete" | "software" | "unknown";
/** Who is slowing the screen down. */
export type Bottleneck = "device" | "network" | "server" | "indeterminate";
/** Memory pressure state when the browser reports it. */
export type MemoryPressure = "nominal" | "fair" | "serious" | "critical";
/** State of the Compute Pressure API for the CPU: the same four words the browser uses. */
export type CpuPressure = "nominal" | "fair" | "serious" | "critical";

/** A named timing: a script (`name` and `ms`) or a named action (`name`, p75 `ms` and `n` runs). */
export type NamedTiming = { name: string; ms: number; n?: number };

/** A named count: a report id (`name`) and how many times it happened in the window (`n`). */
export type NamedCount = { name: string; n: number };

/** Static profile of the device, written once per session (`device` line). */
export type DeviceProfile = {
  /** Logical processors (`hardwareConcurrency`). */
  cpu?: number;
  /** Memory band in GB (0.25, 0.5, 1, 2, 4 or 8). Browsers cap `deviceMemory` at 8, so 8 means "8 GB or more": never the installed RAM. */
  ram_gb?: number;
  /** `ram_gb` is at the ceiling the browser reports (8): the value is a lower bound (flag, derived from `ram_gb`). */
  ramCap?: boolean;
  /** Browser brand. */
  br?: string;
  /** Browser major version. */
  brv?: string;
  /** Platform family. */
  os?: string;
  /** Mobile device. */
  mob?: boolean;
  /** CPU architecture. */
  arch?: string;
  /** 32 or 64. */
  bits?: number;
  /** Language tag. */
  lang?: string;
  /** IANA time zone. */
  tz?: string;
  /** Screen width, multiple of 10. */
  scrW?: number;
  /** Screen height, multiple of 10. */
  scrH?: number;
  /** Device pixel ratio, one decimal. */
  dpr?: number;
  /** Color depth in bits. */
  depth?: number;
  /** Viewport width, multiple of 10. */
  vpW?: number;
  /** Viewport height, multiple of 10. */
  vpH?: number;
  /** Browser zoom in percent, multiple of 5. */
  zoom_pct?: number;
  /** Number of monitors. */
  mon?: number;
  /** Graphics family (brand only, never the model). */
  gpu?: string;
  /** Graphics class. */
  gpuCls?: GpuClass;
  /** Hardware acceleration available. */
  hwAccel?: boolean;
  /** Prefers reduced motion. */
  rm?: boolean;
  /** Color scheme preference. */
  scheme?: "light" | "dark";
  /** Data saver on. */
  saveData?: boolean;
  /** Storage quota band: `1g`, `5g`, `20g`, `100g`, `500g`, `max`. */
  quota?: string;
  /** Storage usage band: `10m`, `100m`, `500m`, `1g`, `5g`, `max`. */
  usage?: string;
  /** Power saver on. */
  psave?: boolean;
  /** The page was discarded and reloaded by the browser. */
  discarded?: boolean;
  /** Device class from `classifyDevice`. */
  devClass?: DeviceClassLetter;
  /** Signals the browser did not offer (keys of this profile and the names of groups whose API was missing or refused: `UNAVAILABLE_GROUP_NAMES`). */
  na?: string[];
  /** Forced colors mode (flag: written only when true). */
  forcedColors?: boolean;
  /** Prefers more contrast (flag). */
  contrastMore?: boolean;
  /** Prefers reduced transparency (flag). */
  reducedTransparency?: boolean;
  /** Pixel ratio of 2 or more (flag). */
  dprHigh?: boolean;
  /** Zoom other than 100% (flag). */
  zoomNot100?: boolean;
  /** Recording mode in force. */
  rec?: RecordingMode;
  /** Groups of signals the session actually collects (`COLLECTION_GROUP_NAMES`): what was turned on, so the record says what it holds. */
  coleta?: string[];
  /** Consent gate of the screen: `on` (a consent function exists and said yes) or `none` (no gate configured). */
  consent?: "on" | "none";
};

/** CPU benchmark of the session (`bench` line). */
export type BenchResult = {
  /** Normalized score, 100 is the reference machine; higher is faster. */
  idx?: number;
  /** The three timed runs in ms. */
  runs_ms?: number[];
  /** Ran in a worker (does not block the page). */
  worker?: boolean;
  /** Change against the earlier runs, percent (negative is slower). */
  drift_pct?: number;
  /** The CPU is busy with something else (flag). */
  cpuCont?: boolean;
};

/** Per-minute summary (`health` line). All fields optional: absent means "not available", zero counters are omitted. */
export type HealthSummary = {
  /** Window start, seconds since the session opened. */
  t0?: number;
  /** Window length in seconds. */
  secs?: number;
  /** Recording mode of the window. */
  rec?: RecordingMode;
  /** Seconds (since session open) until which `full` mode lasts. */
  recUntil_s?: number;
  /** Short version of the host app. */
  appV?: string;
  /** Highest heap in use, MB. */
  heapPk_mb?: number;
  /** Mean heap in use, MB. */
  heapAvg_mb?: number;
  /** Heap limit, MB. */
  heapLim_mb?: number;
  /** Heap trend, MB per minute (least squares). */
  heapTrend_mbpm?: number;
  /** Room left in the browser's heap at the worst point of the window, percent: `100 - peak / limit * 100`. Absent without a heap limit. */
  heapHeadroom_pct?: number;
  /** Total memory by the browser's own measurement, MB. */
  uaMem_mb?: number;
  /** Part of it that belongs to the page, MB. */
  uaMemPage_mb?: number;
  /** Part of it that belongs to other contexts, MB. */
  uaMemOther_mb?: number;
  /** Memory pressure when reported. */
  memPress?: MemoryPressure;
  /** Worst CPU pressure state seen in the window (Compute Pressure, group `cpuPressure`). */
  cpuPress?: CpuPressure;
  /** Share of the observed time, percent, with the CPU in `serious` or `critical`. */
  cpuPressSer_pct?: number;
  /** Browser intervention and deprecation reports in the window (group `reports`). */
  reports_n?: number;
  /** Up to 3 report ids with their counts, prefixed by the kind (`int_` intervention, `dep_` deprecation): the id only, never a URL, file, line or message. */
  reports?: NamedCount[];
  /** Long tasks in the window. */
  lt_n?: number;
  /** Total long task time, ms. */
  lt_ms?: number;
  /** Long task p50, ms. */
  ltP50_ms?: number;
  /** Long task p95, ms. */
  ltP95_ms?: number;
  /** Longest long task, ms. */
  ltMax_ms?: number;
  /** Long animation frames in the window. */
  loaf_n?: number;
  /** Longest long animation frame, ms. */
  loafMax_ms?: number;
  /** Up to 3 scripts that weighed most (`name` and total `ms`), no URL, no query. */
  loafTop?: NamedTiming[];
  /** Interaction latency p50, ms. */
  inp50_ms?: number;
  /** Interaction latency p75, ms. */
  inp75_ms?: number;
  /** Interaction latency p95, ms. */
  inp95_ms?: number;
  /** Event type of the slowest interaction. */
  worstEv?: string;
  /** Target of the slowest interaction: `data-testid`, role or tag. */
  worstTgt?: string;
  /** Latency of the slowest interaction, ms. */
  worstEv_ms?: number;
  /** Frames per second. */
  fps?: number;
  /** Share of slow frames, percent. */
  slowFr_pct?: number;
  /** Frozen frames. */
  frozen_n?: number;
  /** Largest contentful paint, ms. */
  lcp_ms?: number;
  /** Cumulative layout shift in thousandths (0.05 is 50). */
  cls_milli?: number;
  /** First contentful paint, ms. */
  fcp_ms?: number;
  /** Time to first byte, ms. */
  ttfb_ms?: number;
  /** Element type of the LCP. */
  lcpEl?: string;
  /** Slowest phase of the LCP. */
  lcpPh?: string;
  /** Effective connection type. */
  net?: string;
  /** Round trip time estimate, ms. */
  rtt_ms?: number;
  /** Downlink estimate, Mbps. */
  down_mbps?: number;
  /** Data saver on. */
  save?: boolean;
  /** Browser reports online. */
  online?: boolean;
  /** Connection changes in the window. */
  netChg_n?: number;
  /** API call total time p50, ms. */
  api50_ms?: number;
  /** API call total time p95, ms. */
  api95_ms?: number;
  /** API calls in the window. */
  api_n?: number;
  /** Fixed light probe to the consumer's own API, p50, ms. */
  probe_ms?: number;
  /** Probes answered in the window. */
  probeN?: number;
  /** Battery level, percent. */
  batt_pct?: number;
  /** Charging. */
  chg?: boolean;
  /** Power saver suspected. */
  psaveSus?: boolean;
  /** Seconds the tab was visible. */
  vis_s?: number;
  /** Seconds the tab was hidden. */
  hid_s?: number;
  /** Times the tab went to the background. */
  bg_n?: number;
  /** Timers look throttled. */
  thrSus?: boolean;
  /** Times the page was frozen. */
  frz_n?: number;
  /** DOM nodes. */
  dom_n?: number;
  /** DOM depth. */
  domDepth?: number;
  /** Rows of the grid on screen (from a provider given by the host). */
  gridRows?: number;
  /** Up to 3 named actions: p75 `ms` and `n` runs per name given by the host. */
  actions?: NamedTiming[];
  /** Script errors. */
  jsErr_n?: number;
  /** Unhandled rejections. */
  rej_n?: number;
  /** Resource load errors. */
  resErr_n?: number;
  /** Server time p50 (from correlated calls), ms. */
  srv50_ms?: number;
  /** Server time p95, ms. */
  srv95_ms?: number;
  /** Device time p50 (from correlated calls), ms. */
  dev50_ms?: number;
  /** Device time p95, ms. */
  dev95_ms?: number;
  /** Correlated calls (with both server and device time). */
  calls_n?: number;
  /** Verdict of `classifyBottleneck`. */
  bn?: Bottleneck;
  /** Confidence of the verdict, percent. */
  bnConf_pct?: number;
  /** Cost of the collector itself in the window, ms. */
  self_ms?: number;
  /** Why fields were removed: `size` (line budget) or `buffer` (buffer pressure). */
  degraded?: string;
};

/**
 * Continuation of a minute window: the fields that did not fit its `health`
 * line, written as a second `health` line marked `phase=more` with the same
 * `t0`. `mergeHealthMore` puts them back into the window.
 */
export type HealthMore = Pick<HealthSummary, "t0" | "loafTop" | "actions">;

/**
 * Initial page load, written once per session as a `health` line marked
 * `phase=load` (it is not a minute window: it has no `t0` and no `secs`).
 */
export type LoadSummary = {
  /** DNS lookup, ms. */
  dns_ms?: number;
  /** TCP connect without TLS, ms. */
  tcp_ms?: number;
  /** TLS handshake, ms. */
  tls_ms?: number;
  /** Time to first byte, ms. */
  ttfb_ms?: number;
  /** Document download, ms. */
  dl_ms?: number;
  /** From the end of the download to `domInteractive`, ms. */
  parse_ms?: number;
  /** `DOMContentLoaded` finished, ms from the start of the navigation. */
  dcl_ms?: number;
  /** `load` finished, ms from the start of the navigation. */
  load_ms?: number;
  /** Transferred size of the document, KB. */
  xfer_kb?: number;
  /** Decoded size of the document, KB. */
  dec_kb?: number;
  /** Nothing was transferred: served from the cache. */
  cache_hit?: boolean;
  /** Scripts loaded: count and summed time. */
  jsN?: number;
  jsMs?: number;
  /** Stylesheets loaded: count and summed time. */
  cssN?: number;
  cssMs?: number;
  /** `fetch` and XHR calls made during the load: count and summed time. */
  apiN?: number;
  apiMs?: number;
  /** Up to 3 slowest resources, as path only (no host, no query). */
  slowTop?: NamedTiming[];
};

/** Type of a field on the wire. */
export type FieldType =
  | "int"
  | "dec"
  | "bool"
  | "flag"
  | "token"
  | "enum"
  | "list"
  | "numlist"
  | "timings"
  | "counts";

/** How one key is written and read. */
export type FieldSpec = {
  type: FieldType;
  /** Longest text of a `token`, or longest item of a `list`. Default: 24. */
  max?: number;
  /** Allowed values of an `enum`. */
  values?: readonly string[];
  /** A `token` or the names of `timings` and `counts` must pass `safeLabel` (words chosen by the host: nothing that looks like data about a person). */
  label?: boolean;
  /** `timings` carry the run count (`name:ms:n`). `counts` are always `name:n`. */
  counted?: boolean;
  /** The names of `timings` are script file names: `[` and `]` are kept (`index-[hash].js`). */
  resource?: boolean;
};

const TOKEN_UNSAFE = /[^A-Za-z0-9._~/+-]+/g;
const RESOURCE_TOKEN_UNSAFE = /[^A-Za-z0-9._~/+[\]-]+/g;
const MAX_LIST_ITEMS = 16;
const MAX_TIMINGS = 3;
const DEFAULT_TOKEN_MAX = 24;

/**
 * Makes a text safe for a value: only `A-Z a-z 0-9 . _ ~ / + -`, every other
 * run becomes `_`, cut at `max`. Empty when nothing is left.
 */
export function cleanToken(value: unknown, max: number = DEFAULT_TOKEN_MAX): string {
  if (typeof value !== "string" && typeof value !== "number") return "";
  return String(value)
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .replace(TOKEN_UNSAFE, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, max);
}

/** Like `cleanToken`, but keeps `[` and `]` so a script name can carry `[hash]`. */
function cleanResourceToken(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  return value
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .replace(RESOURCE_TOKEN_UNSAFE, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, max);
}

/** What a host-given label (`actions`, `worstTgt`) may look like: a short word-like token, no digits run that could be a document number. */
const SAFE_LABEL = /^[A-Za-z][A-Za-z0-9_-]*$/;
const LONG_DIGIT_RUN = /\d{5}/;

/**
 * Cleans a label chosen by the host (an `audit.span` name, a `data-testid`) with
 * `cleanToken` and keeps it only if it is a short word-like token: it starts
 * with a letter, holds only `A-Z a-z 0-9 _ -` and has no run of 5 digits. Text
 * with an `@`, a dot (a file or an address) or a document-number sized run of
 * digits is dropped (empty).
 *
 * @example
 * safeLabel('save order') // 'save_order'
 * safeLabel('someone@acme.com') // ''
 */
export function safeLabel(value: unknown, max: number = DEFAULT_TOKEN_MAX): string {
  if (typeof value !== "string" || value.includes("@")) return "";
  const label = cleanToken(value, max);
  return SAFE_LABEL.test(label) && !LONG_DIGIT_RUN.test(label) ? label : "";
}

const FORMAT_MODES = ["full", "base"] as const;
const GPU_CLASSES = ["integrated", "discrete", "software", "unknown"] as const;

const int: FieldSpec = { type: "int" };
const dec: FieldSpec = { type: "dec" };
const bool: FieldSpec = { type: "bool" };
const flag: FieldSpec = { type: "flag" };
const token = (max = DEFAULT_TOKEN_MAX): FieldSpec => ({ type: "token", max });
const choice = (values: readonly string[]): FieldSpec => ({
  type: "enum",
  values,
});

/** Device keys in the order they are written. */
export const DEVICE_FIELDS: Readonly<Record<keyof DeviceProfile, FieldSpec>> = {
  cpu: int,
  ram_gb: dec,
  ramCap: flag,
  br: token(16),
  brv: token(6),
  os: token(16),
  mob: bool,
  arch: token(8),
  bits: int,
  lang: token(10),
  tz: token(40),
  scrW: int,
  scrH: int,
  dpr: dec,
  depth: int,
  vpW: int,
  vpH: int,
  zoom_pct: int,
  mon: int,
  gpu: token(12),
  gpuCls: choice(GPU_CLASSES),
  hwAccel: bool,
  rm: bool,
  scheme: choice(["light", "dark"]),
  saveData: bool,
  quota: token(4),
  usage: token(4),
  psave: bool,
  discarded: bool,
  devClass: choice(["A", "B", "C", "D"]),
  forcedColors: flag,
  contrastMore: flag,
  reducedTransparency: flag,
  dprHigh: flag,
  zoomNot100: flag,
  rec: choice(FORMAT_MODES),
  // The policy comes before `na` so that a cut of the line never takes it away.
  coleta: { type: "list", max: 8 },
  consent: choice(["on", "none"]),
  na: { type: "list", max: 12 },
};

/** Load keys in the order they are written; `phase` marks the line as the initial load. */
export const LOAD_FIELDS: Readonly<Record<keyof LoadSummary | "phase", FieldSpec>> = {
  phase: choice(["load"]),
  dns_ms: int,
  tcp_ms: int,
  tls_ms: int,
  ttfb_ms: int,
  dl_ms: int,
  parse_ms: int,
  dcl_ms: int,
  load_ms: int,
  xfer_kb: int,
  dec_kb: int,
  cache_hit: flag,
  jsN: int,
  jsMs: int,
  cssN: int,
  cssMs: int,
  apiN: int,
  apiMs: int,
  slowTop: { type: "timings", max: 24 },
};

/** Short stable names of the collection groups written in `coleta`, in the order of the groups of the browser collector. */
export const COLLECTION_GROUP_NAMES: readonly string[] = [
  "perfil",
  "bench",
  "saude",
  "mem",
  "travas",
  "resp",
  "fluidez",
  "vitais",
  "carga",
  "rede",
  "energia",
  "aba",
  "dom",
  "erros",
  "corr",
  "sonda",
  "gpu",
  "cpuPress",
  "reports",
];

/** Groups that only an explicit `groups.x: true` turns on: `allGroups` never does, so `all` never stands for them. */
export const EXPLICIT_COLLECTION_GROUPS: readonly string[] = [
  "sonda",
  "gpu",
  "cpuPress",
  "reports",
];

/** `coleta=all` stands for every group that `allGroups` turns on (everything except the explicit opt-ins in `EXPLICIT_COLLECTION_GROUPS`). Fixed on purpose: a record that says `all` keeps the meaning it had when it was written. */
export const COLLECTION_ALL = "all";

/** The groups `all` stands for. */
export const COLLECTION_ALL_GROUPS: readonly string[] = COLLECTION_GROUP_NAMES.filter(
  (name) => !EXPLICIT_COLLECTION_GROUPS.includes(name),
);

/** Names, besides the keys of the profile, that `na` may carry: groups whose browser API was not there or was refused. */
export const UNAVAILABLE_GROUP_NAMES: readonly string[] = ["cpuPressure", "reports"];

/** Replaces the groups covered by `all` with the single word, keeping the extras (`all,sonda`). */
export function compactCollection(names: readonly string[]): string[] {
  if (!COLLECTION_ALL_GROUPS.every((name) => names.includes(name))) {
    return [...names];
  }
  return [COLLECTION_ALL, ...names.filter((name) => !COLLECTION_ALL_GROUPS.includes(name))];
}

/** Opens `all` back into the groups it stands for; any other list comes back as it is. */
export function expandCollection(names: readonly string[]): string[] {
  return names.flatMap((name) => (name === COLLECTION_ALL ? COLLECTION_ALL_GROUPS : [name]));
}

/** Bench keys in the order they are written. */
export const BENCH_FIELDS: Readonly<Record<keyof BenchResult, FieldSpec>> = {
  idx: int,
  runs_ms: { type: "numlist" },
  worker: bool,
  drift_pct: dec,
  cpuCont: flag,
};

/** Health keys in the order they are written. */
export const HEALTH_FIELDS: Readonly<Record<keyof HealthSummary, FieldSpec>> = {
  t0: int,
  secs: int,
  rec: choice(FORMAT_MODES),
  recUntil_s: int,
  appV: token(12),
  bn: choice(["device", "network", "server", "indeterminate"]),
  bnConf_pct: int,
  lt_n: int,
  lt_ms: int,
  ltP50_ms: int,
  ltP95_ms: int,
  ltMax_ms: int,
  loaf_n: int,
  loafMax_ms: int,
  loafTop: { type: "timings", max: 24, resource: true },
  inp50_ms: int,
  inp75_ms: int,
  inp95_ms: int,
  worstEv: token(12),
  worstTgt: { type: "token", max: 24, label: true },
  worstEv_ms: int,
  fps: dec,
  slowFr_pct: dec,
  frozen_n: int,
  actions: { type: "timings", max: 20, counted: true, label: true },
  gridRows: int,
  probe_ms: int,
  probeN: int,
  srv50_ms: int,
  srv95_ms: int,
  dev50_ms: int,
  dev95_ms: int,
  calls_n: int,
  api50_ms: int,
  api95_ms: int,
  api_n: int,
  ttfb_ms: int,
  rtt_ms: int,
  down_mbps: dec,
  net: token(8),
  online: bool,
  save: bool,
  netChg_n: int,
  heapPk_mb: int,
  heapAvg_mb: int,
  heapLim_mb: int,
  heapTrend_mbpm: dec,
  heapHeadroom_pct: int,
  uaMem_mb: int,
  uaMemPage_mb: int,
  uaMemOther_mb: int,
  memPress: choice(["nominal", "fair", "serious", "critical"]),
  cpuPress: choice(["nominal", "fair", "serious", "critical"]),
  cpuPressSer_pct: int,
  reports_n: int,
  reports: { type: "counts", max: 24, label: true },
  lcp_ms: int,
  cls_milli: int,
  fcp_ms: int,
  lcpEl: token(12),
  lcpPh: token(12),
  batt_pct: int,
  chg: bool,
  psaveSus: bool,
  vis_s: int,
  hid_s: int,
  bg_n: int,
  thrSus: bool,
  frz_n: int,
  dom_n: int,
  domDepth: int,
  jsErr_n: int,
  rej_n: int,
  resErr_n: int,
  self_ms: int,
  degraded: token(8),
};

/** Keys of the continuation line, in the order they are written: the mark and the window key come first. */
export const MORE_FIELDS: Readonly<Record<keyof HealthMore | "phase", FieldSpec>> = {
  phase: choice(["more"]),
  t0: int,
  loafTop: HEALTH_FIELDS.loafTop,
  actions: HEALTH_FIELDS.actions,
};

function formatDecimal(value: number): string {
  const rounded = Math.round(value * 10) / 10;
  return Object.is(rounded, -0) ? "0" : String(rounded);
}

function timingName(value: unknown, spec: FieldSpec): string {
  if (spec.label) return safeLabel(value, spec.max);
  if (spec.resource) return cleanResourceToken(value, spec.max ?? 24);
  return cleanToken(value, spec.max);
}

function encodeTimings(value: unknown, spec: FieldSpec): string | undefined {
  if (!Array.isArray(value)) return undefined;
  const out: string[] = [];
  for (const item of value.slice(0, MAX_TIMINGS)) {
    const entry = item as Partial<NamedTiming> | null;
    const name = timingName(entry?.name, spec);
    if (!name || typeof entry?.ms !== "number" || !Number.isFinite(entry.ms)) {
      continue;
    }
    const ms = Math.round(entry.ms);
    out.push(
      spec.counted ? `${name}:${ms}:${Math.max(1, Math.round(entry.n ?? 1))}` : `${name}:${ms}`,
    );
  }
  return out.length > 0 ? out.join(",") : undefined;
}

function encodeCounts(value: unknown, spec: FieldSpec): string | undefined {
  if (!Array.isArray(value)) return undefined;
  const out: string[] = [];
  for (const item of value) {
    if (out.length >= MAX_TIMINGS) break;
    const entry = item as Partial<NamedCount> | null;
    const name = safeLabel(entry?.name, spec.max);
    if (!name || typeof entry?.n !== "number" || !Number.isFinite(entry.n)) {
      continue;
    }
    out.push(`${name}:${Math.max(1, Math.round(entry.n))}`);
  }
  return out.length > 0 ? out.join(",") : undefined;
}

/** Value of one field as written, or `undefined` when it must be omitted. */
export function encodeField(value: unknown, spec: FieldSpec): string | undefined {
  switch (spec.type) {
    case "int":
      return typeof value === "number" && Number.isFinite(value)
        ? String(Math.round(value))
        : undefined;
    case "dec":
      return typeof value === "number" && Number.isFinite(value) ? formatDecimal(value) : undefined;
    case "bool":
      return typeof value === "boolean" ? (value ? "1" : "0") : undefined;
    case "flag":
      return value === true ? "1" : undefined;
    case "token":
      return (spec.label ? safeLabel(value, spec.max) : cleanToken(value, spec.max)) || undefined;
    case "enum":
      return typeof value === "string" && spec.values?.includes(value) ? value : undefined;
    case "list": {
      if (!Array.isArray(value)) return undefined;
      const items = value
        .slice(0, MAX_LIST_ITEMS)
        .map((item) => cleanToken(item, spec.max))
        .filter(Boolean);
      return items.length > 0 ? items.join(",") : undefined;
    }
    case "numlist": {
      if (!Array.isArray(value)) return undefined;
      const items = value
        .slice(0, MAX_LIST_ITEMS)
        .filter((item): item is number => typeof item === "number" && Number.isFinite(item))
        .map(formatDecimal);
      return items.length > 0 ? items.join(",") : undefined;
    }
    case "timings":
      return encodeTimings(value, spec);
    case "counts":
      return encodeCounts(value, spec);
  }
}

const INTEGER = /^-?\d{1,9}$/;
const DECIMAL = /^-?\d{1,9}(?:\.\d{1,3})?$/;

/** Reads one written value back; `undefined` when it does not fit the spec. */
export function decodeField(text: string, spec: FieldSpec): unknown {
  switch (spec.type) {
    case "int":
      return INTEGER.test(text) ? Number(text) : undefined;
    case "dec":
      return DECIMAL.test(text) ? Number(text) : undefined;
    case "bool":
      return text === "1" ? true : text === "0" ? false : undefined;
    case "flag":
      return text === "1" ? true : undefined;
    case "token":
      return (spec.label ? safeLabel(text, spec.max) : cleanToken(text, spec.max)) || undefined;
    case "enum":
      return spec.values?.includes(text) ? text : undefined;
    case "list": {
      const items = text
        .split(",")
        .slice(0, MAX_LIST_ITEMS)
        .map((item) => cleanToken(item, spec.max))
        .filter(Boolean);
      return items.length > 0 ? items : undefined;
    }
    case "numlist": {
      const parts = text.split(",").slice(0, MAX_LIST_ITEMS);
      const items = parts.filter((part) => DECIMAL.test(part)).map(Number);
      return items.length > 0 ? items : undefined;
    }
    case "timings": {
      const items: NamedTiming[] = [];
      for (const part of text.split(",").slice(0, MAX_TIMINGS)) {
        const [name = "", ms = "", n] = part.split(":");
        const clean = timingName(name, spec);
        if (!clean || !INTEGER.test(ms)) continue;
        items.push(
          spec.counted && n !== undefined && INTEGER.test(n)
            ? { name: clean, ms: Number(ms), n: Number(n) }
            : { name: clean, ms: Number(ms) },
        );
      }
      return items.length > 0 ? items : undefined;
    }
    case "counts": {
      const items: NamedCount[] = [];
      for (const part of text.split(",").slice(0, MAX_TIMINGS)) {
        const [name = "", n = ""] = part.split(":");
        const clean = safeLabel(name, spec.max);
        if (clean && INTEGER.test(n)) items.push({ name: clean, n: Number(n) });
      }
      return items.length > 0 ? items : undefined;
    }
  }
}

/** The `key=value` pairs of an object, in the order of `fields`; unknown keys and empty values are left out. */
export function encodePairs(
  values: object,
  fields: Readonly<Record<string, FieldSpec>>,
): Map<string, string> {
  const pairs = new Map<string, string>();
  const source = values as Record<string, unknown>;
  for (const [key, spec] of Object.entries(fields)) {
    const written = encodeField(source[key], spec);
    if (written !== undefined) pairs.set(key, written);
  }
  return pairs;
}

/** Joins a sentence and pairs into the text of an event. */
export function joinLine(sentence: string, pairs: ReadonlyMap<string, string>): string {
  const head = sentence.replace(/=/g, " ").replace(/\s+/g, " ").trim();
  const body = [...pairs].map(([key, value]) => `${key}=${value}`).join(" ");
  return head ? `${head} ${body}`.trimEnd() : body;
}

/** Reads the known pairs of a line; the first occurrence of a key wins; the sentence is ignored. */
export function decodePairs(
  text: string,
  fields: Readonly<Record<string, FieldSpec>>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const word of String(text ?? "").split(/\s+/)) {
    const cut = word.indexOf("=");
    if (cut <= 0) continue;
    const key = word.slice(0, cut);
    if (!Object.hasOwn(fields, key) || Object.hasOwn(out, key)) continue;
    const spec = fields[key] as FieldSpec;
    const value = decodeField(word.slice(cut + 1), spec);
    if (value !== undefined) out[key] = value;
  }
  return out;
}

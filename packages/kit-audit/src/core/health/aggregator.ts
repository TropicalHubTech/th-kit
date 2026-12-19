/** Per-minute aggregation: samples in, one `HealthSummary` out. Pure: the caller owns the clock and the timer. */
import { classifyBottleneck, type BottleneckThresholds } from "./bottleneck.ts";
import { distribution, linearSlope, percentile, round1 } from "./numbers.ts";
import { sanitizeResourceName } from "./sanitize.ts";
import {
  cleanToken,
  safeLabel,
  type HealthSummary,
  type NamedTiming,
  type RecordingMode,
} from "./schema.ts";

/** Signals the collector can declare as watched, so a quiet minute reads as zero and not as "unknown". */
export type ObservedSignal =
  | "longTasks"
  | "loaf"
  | "interactions"
  | "frames"
  | "memory"
  | "api"
  | "probe";

/** Fields a collector may set as a snapshot (last value wins); the rest are computed from samples. */
export const SNAPSHOT_KEYS: ReadonlyArray<keyof HealthSummary> = [
  "heapLim_mb",
  "uaMem_mb",
  "uaMemPage_mb",
  "uaMemOther_mb",
  "memPress",
  "cpuPress",
  "cpuPressSer_pct",
  "reports_n",
  "reports",
  "lcp_ms",
  "cls_milli",
  "fcp_ms",
  "ttfb_ms",
  "lcpEl",
  "lcpPh",
  "net",
  "rtt_ms",
  "down_mbps",
  "save",
  "online",
  "batt_pct",
  "chg",
  "psaveSus",
  "vis_s",
  "hid_s",
  "bg_n",
  "thrSus",
  "frz_n",
  "dom_n",
  "domDepth",
  "gridRows",
];

/** Keys kept when the recording mode is `base`. */
export const BASE_HEALTH_KEYS: ReadonlySet<keyof HealthSummary> = new Set([
  "t0",
  "secs",
  "rec",
  "appV",
  "bn",
  "bnConf_pct",
  "heapPk_mb",
  "heapTrend_mbpm",
  "heapHeadroom_pct",
  "cpuPress",
  "cpuPressSer_pct",
  "reports_n",
  "reports",
  "lt_n",
  "lt_ms",
  "ltP95_ms",
  "inp75_ms",
  "fps",
  "ttfb_ms",
  "rtt_ms",
  "net",
  "online",
  "api95_ms",
  "api_n",
  "srv50_ms",
  "dev50_ms",
  "probe_ms",
  "gridRows",
  "actions",
  "jsErr_n",
  "rej_n",
  "self_ms",
  "degraded",
]);

/** Options of `createMinuteAggregator`. */
export type MinuteAggregatorOptions = {
  /** When the session opened, in epoch ms; `t0` counts from it. */
  sessionStartedAt: number;
  /** When the first window started. Default: `sessionStartedAt`. */
  windowStartedAt?: number;
  /** Short version of the host app, written in every summary. */
  appVersion?: string;
  /** Recording mode at the start. Default: `base`. */
  recording?: RecordingMode;
  /** Seconds since the session opened until which `full` lasts. */
  recUntil_s?: number;
  /** Overrides of the limits used for the verdict. */
  thresholds?: Partial<BottleneckThresholds>;
  /** Samples kept per series in a window; beyond it counters still grow. Default: 2000. */
  maxSamples?: number;
};

/** The collector side of the module: feed samples, close a window every minute. */
export type MinuteAggregator = {
  /** Declares signals as watched. */
  observe: (...signals: ObservedSignal[]) => void;
  /** A long task, in ms. */
  addLongTask: (durationMs: number) => void;
  /** A long animation frame, with the scripts it ran (names are cleaned: no URL, no query). */
  addLoaf: (frame: {
    durationMs: number;
    scripts?: ReadonlyArray<{ name: string; ms: number }>;
  }) => void;
  /** One interaction latency; `target` is a `data-testid`, role or tag (never text). */
  addInteraction: (interaction: { durationMs: number; type: string; target?: string }) => void;
  /** Frame counters of a stretch of time. */
  addFrames: (frames: {
    frames: number;
    slowFrames?: number;
    frozenFrames?: number;
    durationMs: number;
  }) => void;
  /** Heap sample; `at` in epoch ms. */
  addMemory: (sample: { at: number; usedMb: number; limitMb?: number }) => void;
  /** One API call: total time, server time and device time (all optional). */
  addApiCall: (call: { totalMs?: number; serverMs?: number; deviceMs?: number }) => void;
  /** Time of one fixed light probe to the host's own API. */
  addProbe: (ms: number) => void;
  /** A span named by the host (`audit.span`), with its duration. */
  addSpan: (span: { name: string; ms: number }) => void;
  /** A script error, an unhandled rejection or a resource error. */
  addError: (kind: "js" | "rejection" | "resource") => void;
  /** The connection changed. */
  addNetworkChange: () => void;
  /** Time the collector itself spent, in ms. */
  addSelfCost: (ms: number) => void;
  /** Sets snapshot fields (last value wins, only `SNAPSHOT_KEYS`). */
  setSnapshot: (values: Partial<HealthSummary>) => void;
  /** Changes the recording mode (for example `full` for a few minutes). */
  setRecording: (mode: RecordingMode, untilSeconds?: number) => void;
  /** Closes the window at `at` (epoch ms) and starts the next; `null` if less than a second passed. */
  close: (at: number) => HealthSummary | null;
};

/**
 * Aggregates named spans into at most `max` actions: p75 of the duration per
 * name and the count, the slowest p75 first (ties by name). Only names given
 * by the host are used, cleaned to a safe token.
 */
export function aggregateActions(
  spans: ReadonlyArray<{ name: string; ms: number }>,
  max = 3,
): NamedTiming[] {
  const byName = new Map<string, number[]>();
  for (const span of spans) {
    const name = safeLabel(span.name, 20);
    if (!name || !Number.isFinite(span.ms) || span.ms < 0) continue;
    byName.set(name, [...(byName.get(name) ?? []), span.ms]);
  }
  return [...byName]
    .map(([name, values]) => ({
      name,
      ms: Math.round(percentile(values, 75) as number),
      n: values.length,
    }))
    .sort((a, b) => b.ms - a.ms || a.name.localeCompare(b.name))
    .slice(0, max);
}

/** Restricts a summary to the `base` keys when the mode is `base`; `full` returns it as is. */
export function applyRecordingMode(summary: HealthSummary, mode: RecordingMode): HealthSummary {
  if (mode === "full") return summary;
  const out: HealthSummary = {};
  for (const key of Object.keys(summary) as Array<keyof HealthSummary>) {
    if (BASE_HEALTH_KEYS.has(key)) {
      (out as Record<string, unknown>)[key] = summary[key];
    }
  }
  return out;
}

/** Mode in force at `nowSeconds`: `full` until `fullUntilSeconds`, `base` after (or without a deadline). */
export function recordingModeAt(
  fullUntilSeconds: number | undefined,
  nowSeconds: number,
): RecordingMode {
  return fullUntilSeconds !== undefined && nowSeconds < fullUntilSeconds ? "full" : "base";
}

type Window = {
  startedAt: number;
  longTasks: number[];
  longTaskCount: number;
  loafDurations: number[];
  loafCount: number;
  loafScripts: Map<string, number>;
  interactions: Array<{ ms: number; type: string; target: string }>;
  frames: { frames: number; slow: number; frozen: number; ms: number };
  memory: Array<{ at: number; usedMb: number }>;
  memoryLimit: number | undefined;
  totals: number[];
  servers: number[];
  devices: number[];
  correlated: number;
  probes: number[];
  spans: Array<{ name: string; ms: number }>;
  errors: { js: number; rejection: number; resource: number };
  networkChanges: number;
  selfCost: number;
  snapshot: Partial<HealthSummary>;
};

function freshWindow(startedAt: number): Window {
  return {
    startedAt,
    longTasks: [],
    longTaskCount: 0,
    loafDurations: [],
    loafCount: 0,
    loafScripts: new Map(),
    interactions: [],
    frames: { frames: 0, slow: 0, frozen: 0, ms: 0 },
    memory: [],
    memoryLimit: undefined,
    totals: [],
    servers: [],
    devices: [],
    correlated: 0,
    probes: [],
    spans: [],
    errors: { js: 0, rejection: 0, resource: 0 },
    networkChanges: 0,
    selfCost: 0,
    snapshot: {},
  };
}

const MIN_TREND_SAMPLES = 3;
const MIN_TREND_SPAN_MS = 20_000;
const MAX_SCRIPT_NAME = 24;

const isNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0;

/**
 * Creates the per-minute aggregator. Feed it samples as they happen and call
 * `close(now)` once a minute; the summary has the percentiles, the memory
 * trend (least squares), the named actions, the verdict of
 * `classifyBottleneck` and, in `base` mode, only the base keys. It never throws.
 */
export function createMinuteAggregator(options: MinuteAggregatorOptions): MinuteAggregator {
  const maxSamples = options.maxSamples ?? 2000;
  let window = freshWindow(options.windowStartedAt ?? options.sessionStartedAt);
  const observed = new Set<ObservedSignal>();
  let mode: RecordingMode = options.recording ?? "base";
  let fullUntil = options.recUntil_s;

  const push = <T>(list: T[], item: T): void => {
    if (list.length < maxSamples) list.push(item);
  };

  function close(at: number): HealthSummary | null {
    const secs = Math.round((at - window.startedAt) / 1000);
    if (!Number.isFinite(secs) || secs < 1) return null;
    const current = window;
    window = freshWindow(at);
    const out: HealthSummary = { ...current.snapshot };
    const set = <K extends keyof HealthSummary>(
      key: K,
      value: HealthSummary[K] | undefined,
    ): void => {
      if (value !== undefined) out[key] = value;
    };
    const count = (key: keyof HealthSummary, value: number): void => {
      if (value > 0) (out as Record<string, unknown>)[key] = value;
    };
    const seen = (signal: ObservedSignal, used: boolean): boolean => used || observed.has(signal);

    set("t0", Math.max(0, Math.round((current.startedAt - options.sessionStartedAt) / 1000)));
    set("secs", secs);
    if (options.appVersion) set("appV", cleanToken(options.appVersion, 12) || undefined);

    const memory = current.memory;
    if (memory.length > 0) {
      const used = memory.map((sample) => sample.usedMb);
      set("heapPk_mb", Math.round(Math.max(...used)));
      set("heapAvg_mb", Math.round(used.reduce((a, b) => a + b, 0) / used.length));
      set(
        "heapLim_mb",
        current.memoryLimit === undefined ? out.heapLim_mb : Math.round(current.memoryLimit),
      );
      const limit = out.heapLim_mb;
      if (limit !== undefined && limit > 0) {
        const peak = Math.max(...used);
        set("heapHeadroom_pct", Math.min(100, Math.max(0, Math.round(100 - (peak / limit) * 100))));
      }
      const first = memory[0];
      const last = memory[memory.length - 1];
      if (
        first &&
        last &&
        memory.length >= MIN_TREND_SAMPLES &&
        last.at - first.at >= MIN_TREND_SPAN_MS
      ) {
        const slope = linearSlope(memory.map((s) => [s.at / 60_000, s.usedMb]));
        if (slope !== undefined) set("heapTrend_mbpm", round1(slope));
      }
    }

    if (seen("longTasks", current.longTaskCount > 0)) {
      set("lt_n", current.longTaskCount);
      set("lt_ms", Math.round(current.longTasks.reduce((a, b) => a + b, 0)));
      const lt = distribution(current.longTasks);
      if (lt) {
        set("ltP50_ms", Math.round(lt.p50));
        set("ltP95_ms", Math.round(lt.p95));
        set("ltMax_ms", Math.round(lt.max));
      }
    }
    if (current.loafCount > 0) {
      set("loaf_n", current.loafCount);
      set("loafMax_ms", Math.round(Math.max(...current.loafDurations)));
      const top = [...current.loafScripts]
        .map(([name, ms]) => ({ name, ms: Math.round(ms) }))
        .sort((a, b) => b.ms - a.ms || a.name.localeCompare(b.name))
        .slice(0, 3);
      if (top.length > 0) set("loafTop", top);
    }

    const inp = distribution(current.interactions.map((i) => i.ms));
    if (inp) {
      set("inp50_ms", Math.round(inp.p50));
      set("inp75_ms", Math.round(inp.p75));
      set("inp95_ms", Math.round(inp.p95));
      let worst = current.interactions[0];
      for (const item of current.interactions) {
        if (worst && item.ms > worst.ms) worst = item;
      }
      if (worst) {
        set("worstEv", cleanToken(worst.type, 12) || undefined);
        set("worstTgt", safeLabel(worst.target, 24) || undefined);
        set("worstEv_ms", Math.round(worst.ms));
      }
    }

    const frames = current.frames;
    if (frames.ms > 0 && frames.frames > 0) {
      set("fps", round1((frames.frames * 1000) / frames.ms));
      set("slowFr_pct", round1((frames.slow / frames.frames) * 100));
      count("frozen_n", frames.frozen);
    }

    const api = distribution(current.totals);
    if (api) {
      set("api50_ms", Math.round(api.p50));
      set("api95_ms", Math.round(api.p95));
      set("api_n", api.n);
    }
    const server = distribution(current.servers);
    if (server) {
      set("srv50_ms", Math.round(server.p50));
      set("srv95_ms", Math.round(server.p95));
    }
    const device = distribution(current.devices);
    if (device) {
      set("dev50_ms", Math.round(device.p50));
      set("dev95_ms", Math.round(device.p95));
    }
    count("calls_n", current.correlated);
    const probe = distribution(current.probes);
    if (probe) {
      set("probe_ms", Math.round(probe.p50));
      set("probeN", probe.n);
    }
    const actions = aggregateActions(current.spans);
    if (actions.length > 0) set("actions", actions);

    count("jsErr_n", current.errors.js);
    count("rej_n", current.errors.rejection);
    count("resErr_n", current.errors.resource);
    count("netChg_n", current.networkChanges);
    count("self_ms", Math.round(current.selfCost));

    const verdict = classifyBottleneck(out, options.thresholds);
    set("bn", verdict.bottleneck);
    if (verdict.bottleneck !== "indeterminate") {
      set("bnConf_pct", Math.round(verdict.confidence * 100));
    }

    const nowSeconds = Math.round((at - options.sessionStartedAt) / 1000);
    const effective = recordingModeAt(fullUntil, nowSeconds);
    if (fullUntil !== undefined && effective === "base") mode = "base";
    set("rec", mode === "full" ? "full" : "base");
    if (mode === "full" && fullUntil !== undefined) set("recUntil_s", fullUntil);
    return applyRecordingMode(out, mode);
  }

  return {
    observe: (...signals) => {
      for (const signal of signals) observed.add(signal);
    },
    addLongTask: (durationMs) => {
      if (!isNumber(durationMs)) return;
      window.longTaskCount += 1;
      push(window.longTasks, durationMs);
    },
    addLoaf: ({ durationMs, scripts }) => {
      if (!isNumber(durationMs)) return;
      window.loafCount += 1;
      push(window.loafDurations, durationMs);
      for (const script of scripts ?? []) {
        const name = sanitizeResourceName(script.name, {
          fileOnly: true,
          maxChars: MAX_SCRIPT_NAME,
        });
        if (!name || !isNumber(script.ms)) continue;
        window.loafScripts.set(name, (window.loafScripts.get(name) ?? 0) + script.ms);
      }
    },
    addInteraction: ({ durationMs, type, target }) => {
      if (!isNumber(durationMs)) return;
      push(window.interactions, { ms: durationMs, type, target: target ?? "" });
    },
    addFrames: ({ frames, slowFrames, frozenFrames, durationMs }) => {
      if (!isNumber(frames) || !isNumber(durationMs)) return;
      window.frames.frames += frames;
      window.frames.ms += durationMs;
      window.frames.slow += isNumber(slowFrames) ? slowFrames : 0;
      window.frames.frozen += isNumber(frozenFrames) ? frozenFrames : 0;
    },
    addMemory: ({ at, usedMb, limitMb }) => {
      if (!Number.isFinite(at) || !isNumber(usedMb)) return;
      push(window.memory, { at, usedMb });
      if (isNumber(limitMb)) window.memoryLimit = limitMb;
    },
    addApiCall: ({ totalMs, serverMs, deviceMs }) => {
      if (isNumber(totalMs)) push(window.totals, totalMs);
      if (isNumber(serverMs)) push(window.servers, serverMs);
      if (isNumber(deviceMs)) push(window.devices, deviceMs);
      if (isNumber(serverMs) && isNumber(deviceMs)) window.correlated += 1;
    },
    addProbe: (ms) => {
      if (isNumber(ms)) push(window.probes, ms);
    },
    addSpan: ({ name, ms }) => {
      if (isNumber(ms)) push(window.spans, { name, ms });
    },
    addError: (kind) => {
      window.errors[kind] += 1;
    },
    addNetworkChange: () => {
      window.networkChanges += 1;
    },
    addSelfCost: (ms) => {
      if (isNumber(ms)) window.selfCost += ms;
    },
    setSnapshot: (values) => {
      for (const key of SNAPSHOT_KEYS) {
        const value = values[key];
        if (value !== undefined) {
          (window.snapshot as Record<string, unknown>)[key] = value;
        }
      }
    },
    setRecording: (next, untilSeconds) => {
      mode = next;
      fullUntil = next === "full" ? untilSeconds : undefined;
    },
    close,
  };
}

/**
 * Pure analysis over parsed summaries, for the CLI and for a browser hook:
 * cost per grid rows, benchmark drift, culprit scripts, version comparison,
 * per-user baseline and alerts. Nothing here reads a clock or writes anywhere.
 */
import { distribution, median, medianAbsoluteDeviation, percentile, round1 } from "./numbers.ts";
import { heapHeadroomOf } from "./bottleneck.ts";
import type { HealthSummary } from "./schema.ts";

// ---- cost per rows -------------------------------------------------------

/** One observation: rows on the grid and time blocked in the same window. */
export type RowSample = { rows: number; stalledMs: number };

/** Bands of rows, lower bound included and upper excluded. */
export const ROW_BANDS: ReadonlyArray<{
  label: string;
  from: number;
  to: number;
}> = [
  { label: "0-50", from: 0, to: 50 },
  { label: "50-100", from: 50, to: 100 },
  { label: "100-150", from: 100, to: 150 },
  { label: "150-250", from: 150, to: 250 },
  { label: "250+", from: 250, to: Infinity },
];

/** Cost of one band. */
export type RowBandCost = {
  band: string;
  /** Samples in the band. */
  n: number;
  /** Blocked ms per 100 rows: total blocked time over total rows, times 100. `undefined` without samples. */
  msPer100Rows: number | undefined;
};

/** Reads `gridRows` and `lt_ms` of each summary as samples (summaries without both are skipped). */
export function rowSamplesOf(summaries: readonly HealthSummary[]): RowSample[] {
  const out: RowSample[] = [];
  for (const summary of summaries) {
    if (summary.gridRows !== undefined && summary.lt_ms !== undefined) {
      out.push({ rows: summary.gridRows, stalledMs: summary.lt_ms });
    }
  }
  return out;
}

/**
 * Blocked ms per 100 rows for each band of rows. Samples with fewer than one
 * row or a negative time are ignored. Always returns the five bands.
 */
export function costPerRows(samples: readonly RowSample[]): RowBandCost[] {
  return ROW_BANDS.map(({ label, from, to }) => {
    const inBand = samples.filter(
      (sample) =>
        Number.isFinite(sample.rows) &&
        Number.isFinite(sample.stalledMs) &&
        sample.rows >= 1 &&
        sample.stalledMs >= 0 &&
        sample.rows >= from &&
        sample.rows < to,
    );
    const rows = inBand.reduce((sum, sample) => sum + sample.rows, 0);
    const stalled = inBand.reduce((sum, sample) => sum + sample.stalledMs, 0);
    return {
      band: label,
      n: inBand.length,
      msPer100Rows: rows > 0 ? round1((stalled / rows) * 100) : undefined,
    };
  });
}

// ---- benchmark drift -----------------------------------------------------

/** One benchmark run of the session. */
export type BenchRun = {
  /** When, in epoch ms. */
  at: number;
  /** Normalized score of the run. */
  index: number;
  /** The tab was quiet (hidden or idle) during the run. */
  quiet?: boolean;
};

/** Limits of `detectBenchDrift` and `shouldRunBench`. */
export type BenchDriftOptions = {
  /** Drop, in percent, from which a quiet tab means the CPU is contended. Default: 25. */
  contentionDropPct?: number;
};

/** Result of `detectBenchDrift`. */
export type BenchDrift = {
  /** Change of the last run against the median of the earlier ones, percent (negative is slower); one decimal. */
  benchDrift_pct: number;
  /** The last run was quiet and fell by at least `contentionDropPct`: something else is using the CPU. */
  cpuContention: boolean;
};

/** Smallest wait between two benchmarks, in ms (once an hour). */
export const BENCH_MIN_INTERVAL_MS = 3_600_000;

/**
 * Compares the last run with the median of the earlier ones. With fewer than
 * two runs there is nothing to compare (`undefined`). `cpuContention` needs
 * the last run to be quiet (so the page itself is not the load) and a drop of
 * at least 25% (configurable).
 */
export function detectBenchDrift(
  history: readonly BenchRun[],
  options: BenchDriftOptions = {},
): BenchDrift | undefined {
  const runs = history
    .filter((run) => Number.isFinite(run.index) && run.index > 0)
    .sort((a, b) => a.at - b.at);
  if (runs.length < 2) return undefined;
  const last = runs[runs.length - 1]!;
  const baseline = median(runs.slice(0, -1).map((run) => run.index)) as number;
  const drift = round1(((last.index - baseline) / baseline) * 100);
  return {
    benchDrift_pct: drift,
    cpuContention: last.quiet === true && drift <= -(options.contentionDropPct ?? 25),
  };
}

/** Whether the benchmark may run now: at most once an hour, and only while the page is idle. */
export function shouldRunBench(state: {
  lastRunAt?: number | undefined;
  now: number;
  isIdle: boolean;
  minIntervalMs?: number;
}): boolean {
  if (!state.isIdle) return false;
  if (state.lastRunAt === undefined) return true;
  return state.now - state.lastRunAt >= (state.minIntervalMs ?? BENCH_MIN_INTERVAL_MS);
}

// ---- culprits ------------------------------------------------------------

/** A script that weighed on the screen across summaries. */
export type Culprit = {
  name: string;
  /** Sum of its time in the summaries, ms. */
  totalMs: number;
  /** Summaries it appeared in. */
  windows: number;
};

/** The `n` scripts (default 3) that weigh most across summaries, heaviest first (ties by name). */
export function topCulprits(summaries: readonly HealthSummary[], n = 3): Culprit[] {
  const byName = new Map<string, Culprit>();
  for (const summary of summaries) {
    for (const script of summary.loafTop ?? []) {
      const known = byName.get(script.name) ?? {
        name: script.name,
        totalMs: 0,
        windows: 0,
      };
      known.totalMs += script.ms;
      known.windows += 1;
      byName.set(script.name, known);
    }
  }
  return [...byName.values()]
    .sort((a, b) => b.totalMs - a.totalMs || a.name.localeCompare(b.name))
    .slice(0, n);
}

// ---- before and after a deploy ------------------------------------------

/** Blocked ms per minute of a window (`lt_ms` scaled to 60 s); `undefined` without both fields. */
export function stalledMsPerMinute(summary: HealthSummary): number | undefined {
  return summary.lt_ms !== undefined && summary.secs
    ? Math.round((summary.lt_ms * 60) / summary.secs)
    : undefined;
}

/** Numbers of one app version. */
export type VersionStats = {
  version: string;
  /** Summaries of the version. */
  windows: number;
  inp75_p50?: number;
  inp75_p75?: number;
  stallPerMin_p50?: number;
  stallPerMin_p75?: number;
  fps_p50?: number;
  /** Share, percent, of judged windows whose bottleneck is the device. */
  deviceBottleneck_pct?: number;
};

/** Verdict of one metric or of a comparison. */
export type Verdict = "worse" | "same" | "better";

/** Limits for a metric to count as changed: both the absolute and the relative change must be reached. */
export type VersionCompareThresholds = {
  /** Windows a version needs before it is judged. */
  minWindows: number;
  inp75: { abs: number; rel: number };
  stallPerMin: { abs: number; rel: number };
  fps: { abs: number; rel: number };
  /** Percentage points of windows blamed on the device. */
  deviceBottleneck: { abs: number; rel: number };
};

/** Default: INP 20 ms and 15%, blocked 500 ms/min and 20%, fps 3 and 10%, device share 10 points; 3 windows per version. */
export const defaultVersionCompareThresholds: VersionCompareThresholds = {
  minWindows: 3,
  inp75: { abs: 20, rel: 0.15 },
  stallPerMin: { abs: 500, rel: 0.2 },
  fps: { abs: 3, rel: 0.1 },
  deviceBottleneck: { abs: 10, rel: 0 },
};

/** Change from one version to the next. */
export type VersionComparison = {
  from: string;
  to: string;
  /** Both versions have at least `minWindows` summaries; otherwise the verdict is `same`. */
  enough: boolean;
  /** `to` minus `from` for each metric that both have. */
  deltas: {
    inp75_p75?: number;
    stallPerMin_p75?: number;
    fps_p50?: number;
    deviceBottleneck_pct?: number;
  };
  /** Verdict per metric present in `deltas`. */
  metrics: Partial<Record<keyof VersionComparison["deltas"], Verdict>>;
  /** `worse` if more metrics got worse than better, `better` for the opposite, else `same`. */
  verdict: Verdict;
};

/** Result of `compareVersions`. */
export type VersionReport = {
  /** In order of first appearance. */
  versions: VersionStats[];
  /** Each version against the one before it. */
  comparisons: VersionComparison[];
};

function statsOf(version: string, group: HealthSummary[]): VersionStats {
  const stats: VersionStats = { version, windows: group.length };
  const inp = distribution(group.map((s) => s.inp75_ms));
  if (inp) {
    stats.inp75_p50 = inp.p50;
    stats.inp75_p75 = inp.p75;
  }
  const stall = distribution(group.map(stalledMsPerMinute));
  if (stall) {
    stats.stallPerMin_p50 = stall.p50;
    stats.stallPerMin_p75 = stall.p75;
  }
  const fps = percentile(
    group.map((s) => s.fps),
    50,
  );
  if (fps !== undefined) stats.fps_p50 = fps;
  const judged = group.filter((s) => s.bn !== undefined && s.bn !== "indeterminate");
  if (judged.length > 0) {
    stats.deviceBottleneck_pct = round1(
      (judged.filter((s) => s.bn === "device").length / judged.length) * 100,
    );
  }
  return stats;
}

function judge(
  from: number,
  to: number,
  limit: { abs: number; rel: number },
  higherIsWorse: boolean,
): Verdict {
  const delta = to - from;
  const changed = Math.abs(delta) >= limit.abs && Math.abs(delta) >= limit.rel * Math.abs(from);
  if (!changed) return "same";
  return delta > 0 === higherIsWorse ? "worse" : "better";
}

/**
 * Groups summaries by `appV` (those without a version are left out) and
 * compares each version with the previous one by INP p75, blocked time per
 * minute, fps and the share of windows blamed on the device.
 */
export function compareVersions(
  summaries: readonly HealthSummary[],
  overrides: Partial<VersionCompareThresholds> = {},
): VersionReport {
  const limits = { ...defaultVersionCompareThresholds, ...overrides };
  const groups = new Map<string, HealthSummary[]>();
  for (const summary of summaries) {
    if (!summary.appV) continue;
    groups.set(summary.appV, [...(groups.get(summary.appV) ?? []), summary]);
  }
  const versions = [...groups].map(([version, group]) => statsOf(version, group));
  const comparisons: VersionComparison[] = [];
  for (let index = 1; index < versions.length; index += 1) {
    const from = versions[index - 1]!;
    const to = versions[index]!;
    const enough = from.windows >= limits.minWindows && to.windows >= limits.minWindows;
    const deltas: VersionComparison["deltas"] = {};
    const metrics: VersionComparison["metrics"] = {};
    const pairs: Array<{
      key: keyof VersionComparison["deltas"];
      before: number | undefined;
      after: number | undefined;
      limit: { abs: number; rel: number };
      higherIsWorse: boolean;
    }> = [
      {
        key: "inp75_p75",
        before: from.inp75_p75,
        after: to.inp75_p75,
        limit: limits.inp75,
        higherIsWorse: true,
      },
      {
        key: "stallPerMin_p75",
        before: from.stallPerMin_p75,
        after: to.stallPerMin_p75,
        limit: limits.stallPerMin,
        higherIsWorse: true,
      },
      {
        key: "fps_p50",
        before: from.fps_p50,
        after: to.fps_p50,
        limit: limits.fps,
        higherIsWorse: false,
      },
      {
        key: "deviceBottleneck_pct",
        before: from.deviceBottleneck_pct,
        after: to.deviceBottleneck_pct,
        limit: limits.deviceBottleneck,
        higherIsWorse: true,
      },
    ];
    let worse = 0;
    let better = 0;
    for (const pair of pairs) {
      if (pair.before === undefined || pair.after === undefined) continue;
      deltas[pair.key] = round1(pair.after - pair.before);
      const verdict = enough
        ? judge(pair.before, pair.after, pair.limit, pair.higherIsWorse)
        : "same";
      metrics[pair.key] = verdict;
      if (verdict === "worse") worse += 1;
      if (verdict === "better") better += 1;
    }
    comparisons.push({
      from: from.version,
      to: to.version,
      enough,
      deltas,
      metrics,
      verdict: worse > better ? "worse" : better > worse ? "better" : "same",
    });
  }
  return { versions, comparisons };
}

// ---- user baseline -------------------------------------------------------

/** Metrics that have a baseline. */
export const BASELINE_METRICS = [
  "inp75_ms",
  "stallPerMin_ms",
  "fps",
  "ltP95_ms",
  "heapPk_mb",
  "api95_ms",
] as const;

/** Name of a metric with a baseline. */
export type BaselineMetric = (typeof BASELINE_METRICS)[number];

/** Median, MAD and sample count of one metric. */
export type MetricBaseline = { median: number; mad: number; n: number };

/** The usual values of one user. */
export type UserBaseline = Partial<Record<BaselineMetric, MetricBaseline>>;

/** Value of a metric in one summary. */
export function metricOf(summary: HealthSummary, metric: BaselineMetric): number | undefined {
  return metric === "stallPerMin_ms" ? stalledMsPerMinute(summary) : summary[metric];
}

/** Smallest number of samples for a metric to have a baseline. */
export const BASELINE_MIN_SAMPLES = 5;

/** Median and MAD of each metric over the summaries of one user; metrics with fewer than `minSamples` values are left out. */
export function userBaseline(
  summaries: readonly HealthSummary[],
  minSamples: number = BASELINE_MIN_SAMPLES,
): UserBaseline {
  const baseline: UserBaseline = {};
  for (const metric of BASELINE_METRICS) {
    const values = summaries
      .map((summary) => metricOf(summary, metric))
      .filter((value): value is number => value !== undefined);
    if (values.length < minSamples) continue;
    const center = median(values) as number;
    baseline[metric] = {
      median: center,
      mad: medianAbsoluteDeviation(values, center) as number,
      n: values.length,
    };
  }
  return baseline;
}

/** Robust z-score from which a window is "worse than usual" (Iglewicz and Hoaglin). */
export const DEFAULT_DEVIATION_Z = 3.5;

/** How far a metric is from the usual. */
export type MetricDeviation = {
  value: number;
  median: number;
  /** Robust z: `0.6745 * (value - median) / max(MAD, 5% of median, 1)`, with the sign flipped for fps so that positive always means worse. */
  z: number;
};

/** Result of `deviationFromBaseline`. */
export type BaselineDeviation = {
  metrics: Partial<Record<BaselineMetric, MetricDeviation>>;
  /** Metric with the highest z, when any is present. */
  worst?: { metric: BaselineMetric; z: number };
  /** The highest z reaches the limit. */
  worseThanUsual: boolean;
};

/**
 * Compares a window with the user's own baseline using the robust z-score
 * (median and MAD, so a few bad minutes do not distort "normal"). Metrics
 * without a baseline or without a value in `current` are skipped.
 */
export function deviationFromBaseline(
  current: HealthSummary,
  baseline: UserBaseline,
  limitZ: number = DEFAULT_DEVIATION_Z,
): BaselineDeviation {
  const metrics: BaselineDeviation["metrics"] = {};
  let worst: BaselineDeviation["worst"];
  for (const metric of BASELINE_METRICS) {
    const base = baseline[metric];
    const value = metricOf(current, metric);
    if (!base || value === undefined) continue;
    const spread = Math.max(base.mad, 0.05 * Math.abs(base.median), 1);
    const raw = (0.6745 * (value - base.median)) / spread;
    const z = round1(metric === "fps" ? -raw : raw);
    metrics[metric] = { value, median: base.median, z };
    if (!worst || z > worst.z) worst = { metric, z };
  }
  return {
    metrics,
    ...(worst ? { worst } : {}),
    worseThanUsual: worst !== undefined && worst.z >= limitZ,
  };
}

// ---- alerts --------------------------------------------------------------

/** A summary and the session it belongs to, in time order. */
export type AlertSample = { sessionId: string; summary: HealthSummary };

/** Severity of an alert. */
export type AlertSeverity = "warning" | "critical";

/** What `evaluateAlerts` hands back; the library only evaluates, the caller decides where it goes. */
export type HealthAlert = {
  /** Rule that fired: `inp-streak`, `stalled-time`, `memory-leak` or `heap-pressure`. */
  rule: string;
  severity: AlertSeverity;
  /** Numbers that justify the alert. */
  evidence: Record<string, number | string>;
};

/** Rules and limits of `evaluateAlerts`; each rule can be switched off with `enabled: false`. */
export type AlertRules = {
  /** INP p75 above the limit in the last `sessions` sessions in a row. */
  inpStreak: {
    enabled: boolean;
    limitMs: number;
    sessions: number;
    criticalFactor: number;
  };
  /** Blocked ms per minute above the limit over the last `windows` windows. */
  stalledTime: {
    enabled: boolean;
    limitMsPerMin: number;
    windows: number;
    criticalMsPerMin: number;
  };
  /** Heap trend at or above the limit in the last `windows` windows of the last session. */
  memoryLeak: {
    enabled: boolean;
    trendMbPerMin: number;
    windows: number;
    criticalHeapShare: number;
  };
  /** Little heap headroom left, and still growing, in the last `windows` windows of the last session. */
  heapPressure: {
    enabled: boolean;
    /** Headroom in percent at or below which the rule fires. */
    headroomPct: number;
    /** Heap growth in MB per minute the windows must show too. */
    trendMbPerMin: number;
    windows: number;
    /** Headroom in percent at or below which the alert is critical. */
    criticalHeadroomPct: number;
  };
};

/** Defaults: INP p75 above 500 ms in 3 sessions (critical at 2x); more than 6000 ms/min blocked over 3 windows (critical at 15000); heap growing at 3 MB/min or more over 5 windows (critical when the peak is at 80% of the limit). */
export const defaultAlertRules: AlertRules = {
  inpStreak: { enabled: true, limitMs: 500, sessions: 3, criticalFactor: 2 },
  stalledTime: {
    enabled: true,
    limitMsPerMin: 6000,
    windows: 3,
    criticalMsPerMin: 15_000,
  },
  memoryLeak: {
    enabled: true,
    trendMbPerMin: 3,
    windows: 5,
    criticalHeapShare: 0.8,
  },
  heapPressure: {
    enabled: true,
    headroomPct: 15,
    trendMbPerMin: 1,
    windows: 3,
    criticalHeadroomPct: 5,
  },
};

/** Overrides of `AlertRules`: each rule is merged over the default one. */
export type AlertRuleOverrides = {
  [K in keyof AlertRules]?: Partial<AlertRules[K]>;
};

function sessionsInOrder(samples: readonly AlertSample[]): Array<[string, HealthSummary[]]> {
  const bySession = new Map<string, HealthSummary[]>();
  for (const sample of samples) {
    bySession.set(sample.sessionId, [...(bySession.get(sample.sessionId) ?? []), sample.summary]);
  }
  return [...bySession];
}

/**
 * Evaluates the rules over summaries in time order. Pure: it returns the
 * alerts and writes nothing anywhere (no CRM, no log).
 *
 * @example
 * evaluateAlerts(samples).map((alert) => alert.rule)
 */
export function evaluateAlerts(
  samples: readonly AlertSample[],
  overrides: AlertRuleOverrides = {},
): HealthAlert[] {
  const rules: AlertRules = {
    inpStreak: { ...defaultAlertRules.inpStreak, ...overrides.inpStreak },
    stalledTime: { ...defaultAlertRules.stalledTime, ...overrides.stalledTime },
    memoryLeak: { ...defaultAlertRules.memoryLeak, ...overrides.memoryLeak },
    heapPressure: {
      ...defaultAlertRules.heapPressure,
      ...overrides.heapPressure,
    },
  };
  const alerts: HealthAlert[] = [];
  const sessions = sessionsInOrder(samples);

  const inp = rules.inpStreak;
  if (inp.enabled && sessions.length >= inp.sessions) {
    const recent = sessions
      .slice(-inp.sessions)
      .map(([, group]) => median(group.map((s) => s.inp75_ms)));
    if (recent.every((value) => value !== undefined && value > inp.limitMs)) {
      const worst = Math.max(...(recent as number[]));
      alerts.push({
        rule: "inp-streak",
        severity: worst >= inp.limitMs * inp.criticalFactor ? "critical" : "warning",
        evidence: {
          sessions: inp.sessions,
          limit_ms: inp.limitMs,
          worstMedian_ms: Math.round(worst),
        },
      });
    }
  }

  const stalled = rules.stalledTime;
  const perMinute = samples
    .map((sample) => stalledMsPerMinute(sample.summary))
    .filter((value): value is number => value !== undefined);
  if (stalled.enabled && perMinute.length >= stalled.windows) {
    const recent = perMinute.slice(-stalled.windows);
    const mean = Math.round(recent.reduce((a, b) => a + b, 0) / recent.length);
    if (mean > stalled.limitMsPerMin) {
      alerts.push({
        rule: "stalled-time",
        severity: mean >= stalled.criticalMsPerMin ? "critical" : "warning",
        evidence: {
          windows: stalled.windows,
          limit_msPerMin: stalled.limitMsPerMin,
          mean_msPerMin: mean,
        },
      });
    }
  }

  const memory = rules.memoryLeak;
  const lastSession = sessions[sessions.length - 1];
  if (memory.enabled && lastSession && lastSession[1].length >= memory.windows) {
    const recent = lastSession[1].slice(-memory.windows);
    if (
      recent.every(
        (s) => s.heapTrend_mbpm !== undefined && s.heapTrend_mbpm >= memory.trendMbPerMin,
      )
    ) {
      const last = recent[recent.length - 1]!;
      const share =
        last.heapPk_mb !== undefined && last.heapLim_mb ? last.heapPk_mb / last.heapLim_mb : 0;
      alerts.push({
        rule: "memory-leak",
        severity: share >= memory.criticalHeapShare ? "critical" : "warning",
        evidence: {
          windows: memory.windows,
          trendLast_mbpm: last.heapTrend_mbpm as number,
          heapShare_pct: Math.round(share * 100),
        },
      });
    }
  }

  const pressure = rules.heapPressure;
  if (pressure.enabled && lastSession && lastSession[1].length >= pressure.windows) {
    const recent = lastSession[1].slice(-pressure.windows);
    const headrooms = recent.map((s) => heapHeadroomOf(s));
    if (
      headrooms.every((value) => value !== undefined && value <= pressure.headroomPct) &&
      recent.every(
        (s) => s.heapTrend_mbpm !== undefined && s.heapTrend_mbpm >= pressure.trendMbPerMin,
      )
    ) {
      const lowest = Math.min(...(headrooms as number[]));
      alerts.push({
        rule: "heap-pressure",
        severity: lowest <= pressure.criticalHeadroomPct ? "critical" : "warning",
        evidence: {
          windows: pressure.windows,
          headroom_pct: lowest,
          trendLast_mbpm: recent[recent.length - 1]!.heapTrend_mbpm as number,
        },
      });
    }
  }
  return alerts;
}

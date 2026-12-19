/**
 * Per-user health report and the fleet ranking, built only from the pure
 * analyses of `@tropicalhub/audit-core`. A missing signal is `null`
 * ("indisponível"), never zero, and nothing here throws on bad data.
 */
import {
  classifyBottleneck,
  classifyDevice,
  compareVersions,
  costPerRows,
  detectBenchDrift,
  deviationFromBaseline,
  distribution,
  evaluateAlerts,
  median,
  metricOf,
  percentile,
  rowSamplesOf,
  stalledMsPerMinute,
  expandCollection,
  topCulprits,
  userBaseline,
  type AlertRuleOverrides,
  type BaselineMetric,
  type Bottleneck,
  type Culprit,
  type DeviceClassLetter,
  type HealthAlert,
  type HealthSummary,
  type LoadSummary,
  type RowBandCost,
  type VersionReport,
} from "../core/index.ts";
import {
  DEFAULT_LEAK_TREND_MB_PER_MIN,
  type DeviceSettings,
  type FleetScoreWeights,
} from "./device-config.ts";
import { groupByUser, type DeviceSession } from "./device-model.ts";
import { gpuTierOf, type GpuTier } from "./gpu-tier.ts";

const round1 = (value: number): number => Math.round(value * 10) / 10;
const orNull = (value: number | undefined): number | null => (value === undefined ? null : value);

/** Version of the JSON the device-health commands print. */
/** Largest RAM value browsers report: anything at or above it is a lower bound. */
const RAM_CAP_GB = 8;

export const DEVICE_JSON_VERSION = 1;

/** Slow named action: p75 of its window durations and how many times it ran. */
export type SlowAction = { name: string; p75Ms: number; runs: number };

/** Where the time went, in percent of the judged time. */
export type BottleneckShare = {
  device: number;
  server: number;
  network: number;
  /** Percent of the whole time no verdict could be given for. */
  undeterminedPct: number;
};

/** How far the recent minutes are from the user's own normal. */
export type BaselineReport = {
  worseThanUsual: boolean;
  worst: { metric: BaselineMetric; z: number } | null;
  metrics: Array<{
    metric: BaselineMetric;
    value: number;
    median: number;
    z: number;
  }>;
};

/** What the latest session says it collected: the proof of what was and was not collected. */
export type CollectionPolicy = {
  /** Groups turned on (`COLLECTION_GROUP_NAMES`); empty when none. */
  groups: string[];
  /** `on` (a consent gate said yes), `none` (no gate configured) or `null` (not registered). */
  consent: "on" | "none" | null;
};

/** Signals that only newer collectors write; read by name and tolerated when absent. */
export type UserExtras = {
  /** Worst CPU pressure state seen in the windows. */
  cpuPressure: string | null;
  /** Highest share of the window spent in serious CPU pressure, percent. */
  cpuPressureSeriousPct: number | null;
  /** Browser reports received, summed over the windows. */
  reports: number | null;
  /** Smallest free share of the heap limit, percent. */
  heapHeadroomPct: number | null;
};

const PRESSURE_ORDER = ["nominal", "fair", "serious", "critical"];

const rawField = (record: object | undefined, name: string): unknown =>
  record === undefined ? undefined : (record as Record<string, unknown>)[name];

const numberField = (record: object, name: string): number | undefined => {
  const value = rawField(record, name);
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
};

/** True for `true` and for the wire flag `1`. */
export const isFlagOn = (value: unknown): boolean => value === true || value === 1;

/** Reads the newer window signals by name; a window without them contributes nothing. */
export function extrasOf(windows: readonly object[]): UserExtras {
  const pressures = windows
    .map((summary) => rawField(summary, "cpuPress"))
    .filter((value): value is string => typeof value === "string" && PRESSURE_ORDER.includes(value))
    .sort((a, b) => PRESSURE_ORDER.indexOf(b) - PRESSURE_ORDER.indexOf(a));
  const column = (name: string): number[] =>
    windows
      .map((summary) => numberField(summary, name))
      .filter((value): value is number => value !== undefined);
  const serious = column("cpuPressSer_pct");
  const reports = column("reports_n");
  const headroom = column("heapHeadroom_pct");
  return {
    cpuPressure: pressures[0] ?? null,
    cpuPressureSeriousPct: serious.length > 0 ? Math.max(...serious) : null,
    reports: reports.length > 0 ? reports.reduce((sum, item) => sum + item, 0) : null,
    heapHeadroomPct: headroom.length > 0 ? Math.min(...headroom) : null,
  };
}

/** Everything the CLI knows about one user. */
export type UserHealth = {
  user: string;
  objectIds: string[];
  sessions: number;
  windows: number;
  versions: string[];
  profile: {
    os: string | null;
    browser: string | null;
    cores: number | null;
    ramGb: number | null;
    /** The memory band is a ceiling ("8 or more"), not an exact size. */
    ramCapped: boolean;
    gpu: string | null;
    gpuClass: string | null;
    gpuTier: GpuTier;
    mobile: boolean | null;
    screen: string | null;
  };
  /** `null` for records written before the policy was registered ("política não registrada"). */
  collection: CollectionPolicy | null;
  /** Initial page load of the latest session that has one; `null` when absent. */
  load: LoadSummary | null;
  deviceClass: DeviceClassLetter | null;
  deviceClassConfidence: number;
  benchmark: {
    index: number | null;
    driftPct: number | null;
    cpuContention: boolean | null;
  };
  memory: {
    peakMb: number | null;
    trendMbPerMin: number | null;
    leakSuspected: boolean | null;
  };
  stalled: { pctOfTime: number | null; msPerMinute: number | null };
  inp: { p75Ms: number | null; p95Ms: number | null };
  fps: number | null;
  /** Newer collector signals; each is `null` when the records do not carry it. */
  extras: UserExtras;
  network: { rttMs: number | null; probeMs: number | null };
  bottleneck: BottleneckShare | null;
  /** Share, percent, of the sessions with a verdict whose main cause is the device. */
  deviceBottleneckSessionsPct: number | null;
  culprits: Culprit[];
  slowActions: SlowAction[];
  costPerRows: RowBandCost[];
  baseline: BaselineReport | null;
  /** 0 (healthy) to 100 (worst); `null` without any scored signal. */
  score: number | null;
};

function verdictOf(summary: HealthSummary, settings: DeviceSettings): Bottleneck | undefined {
  if (Object.keys(settings.thresholds.bottleneck).length > 0) {
    return classifyBottleneck(summary, settings.thresholds.bottleneck).bottleneck;
  }
  return summary.bn ?? classifyBottleneck(summary).bottleneck;
}

/** Time-weighted share of each cause among the windows that have a verdict. */
function shareOf(
  windows: readonly HealthSummary[],
  settings: DeviceSettings,
): BottleneckShare | null {
  const seconds = { device: 0, server: 0, network: 0, none: 0 };
  for (const summary of windows) {
    const verdict = verdictOf(summary, settings);
    const weight = summary.secs ?? 60;
    if (verdict === "device") seconds.device += weight;
    else if (verdict === "server") seconds.server += weight;
    else if (verdict === "network") seconds.network += weight;
    else seconds.none += weight;
  }
  const judged = seconds.device + seconds.server + seconds.network;
  const total = judged + seconds.none;
  if (judged === 0) return null;
  return {
    device: round1((seconds.device / judged) * 100),
    server: round1((seconds.server / judged) * 100),
    network: round1((seconds.network / judged) * 100),
    undeterminedPct: round1((seconds.none / total) * 100),
  };
}

function slowActionsOf(windows: readonly HealthSummary[]): SlowAction[] {
  const byName = new Map<string, { values: number[]; runs: number }>();
  for (const summary of windows) {
    for (const action of summary.actions ?? []) {
      const known = byName.get(action.name) ?? { values: [], runs: 0 };
      known.values.push(action.ms);
      known.runs += action.n ?? 1;
      byName.set(action.name, known);
    }
  }
  return [...byName]
    .map(([name, { values, runs }]) => ({
      name,
      p75Ms: percentile(values, 75) as number,
      runs,
    }))
    .sort((a, b) => b.p75Ms - a.p75Ms || a.name.localeCompare(b.name))
    .slice(0, 3);
}

/** Median of each baseline metric over the last windows, as one synthetic window. */
function recentTypical(recent: readonly HealthSummary[]): HealthSummary {
  const typical: HealthSummary = { secs: 60 };
  const pick = (metric: BaselineMetric): number | undefined =>
    median(recent.map((summary) => metricOf(summary, metric)));
  const stalled = pick("stallPerMin_ms");
  if (stalled !== undefined) typical.lt_ms = stalled;
  for (const metric of ["inp75_ms", "fps", "ltP95_ms", "heapPk_mb", "api95_ms"] as const) {
    const value = pick(metric);
    if (value !== undefined) typical[metric] = value;
  }
  return typical;
}

const BASELINE_RECENT_WINDOWS = 3;

function baselineOf(
  windows: readonly HealthSummary[],
  settings: DeviceSettings,
): BaselineReport | null {
  if (windows.length <= BASELINE_RECENT_WINDOWS) return null;
  const history = windows.slice(0, -BASELINE_RECENT_WINDOWS);
  const baseline = userBaseline(history);
  if (Object.keys(baseline).length === 0) return null;
  const result = deviationFromBaseline(
    recentTypical(windows.slice(-BASELINE_RECENT_WINDOWS)),
    baseline,
    settings.thresholds.deviationZ,
  );
  return {
    worseThanUsual: result.worseThanUsual,
    worst: result.worst ?? null,
    metrics: Object.entries(result.metrics).map(([metric, item]) => ({
      metric: metric as BaselineMetric,
      value: item.value,
      median: item.median,
      z: item.z,
    })),
  };
}

const CLASS_TIER: Record<DeviceClassLetter, number> = { A: 0, B: 1, C: 2, D: 3 };
const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));

/**
 * Score of a user from 0 (healthy) to 100 (worst): the weighted mean of the
 * components that exist. Blocked share 20% or more, INP p75 of 1000 ms or more,
 * every judged minute on the device, class D and 15 fps or less each count as
 * 1 (see `docs/device-health.md`). `null` when no component exists.
 */
export function fleetScore(
  signals: {
    stalledPct: number | null;
    inp75: number | null;
    deviceSharePct: number | null;
    deviceClass: DeviceClassLetter | null;
    fps: number | null;
  },
  weights: FleetScoreWeights,
): number | null {
  const parts: Array<[number, number | null]> = [
    [weights.stalled, signals.stalledPct === null ? null : clamp01(signals.stalledPct / 20)],
    [weights.inp, signals.inp75 === null ? null : clamp01(signals.inp75 / 1000)],
    [
      weights.deviceShare,
      signals.deviceSharePct === null ? null : clamp01(signals.deviceSharePct / 100),
    ],
    [
      weights.deviceClass,
      signals.deviceClass === null ? null : CLASS_TIER[signals.deviceClass] / 3,
    ],
    [weights.fps, signals.fps === null ? null : clamp01((60 - signals.fps) / 45)],
  ];
  let weight = 0;
  let sum = 0;
  for (const [partWeight, value] of parts) {
    if (value === null) continue;
    weight += partWeight;
    sum += partWeight * value;
  }
  return weight === 0 ? null : round1((sum / weight) * 100);
}

/** Policy of the latest session that registered one; `null` for old records. */
function collectionOf(latestFirst: readonly DeviceSession[]): CollectionPolicy | null {
  for (const session of latestFirst) {
    const device = session.device;
    if (!device || (device.coleta === undefined && device.consent === undefined)) {
      continue;
    }
    return {
      groups: expandCollection(device.coleta ?? []),
      consent: device.consent ?? null,
    };
  }
  return null;
}

/** The report of one user from the sessions they declared (any order). */
export function analyzeUser(
  user: string,
  sessions: readonly DeviceSession[],
  settings: DeviceSettings,
): UserHealth {
  const ordered = [...sessions].sort((a, b) => (a.startMs ?? 0) - (b.startMs ?? 0));
  const timed = ordered.flatMap((session) => session.windows).sort((a, b) => a.at - b.at);
  const windows = timed.map((window) => window.summary);
  const last = [...ordered].reverse();
  const latestDevice = last.find((session) => session.device)?.device;
  const latestBench = last.find((session) => session.bench);
  const benchRuns = ordered.flatMap((session) => session.benchRuns);

  const benchIndex = latestBench?.bench?.idx;
  let driftPct = latestBench?.bench?.drift_pct;
  let contention = latestBench?.bench?.cpuCont;
  if (driftPct === undefined && benchRuns.length >= 2) {
    const computed = detectBenchDrift(
      benchRuns
        .filter((run) => run.idx !== undefined)
        .map((run, order) => ({ at: order, index: run.idx as number })),
    );
    driftPct = computed?.benchDrift_pct;
    contention = computed?.cpuContention;
  }

  const deviceClass =
    latestDevice?.devClass ??
    classifyDevice(
      {
        cores: latestDevice?.cpu,
        memGb: latestDevice?.ram_gb,
        benchIndex,
        gpuClass: latestDevice?.gpuCls,
      },
      settings.thresholds.deviceClass,
    ).devClass;
  const classConfidence = classifyDevice(
    {
      cores: latestDevice?.cpu,
      memGb: latestDevice?.ram_gb,
      benchIndex,
      gpuClass: latestDevice?.gpuCls,
    },
    settings.thresholds.deviceClass,
  ).confidence;

  let stalledMs = 0;
  let stalledSecs = 0;
  for (const summary of windows) {
    if (summary.lt_ms !== undefined && summary.secs) {
      stalledMs += summary.lt_ms;
      stalledSecs += summary.secs;
    }
  }
  const stalledPct = stalledSecs > 0 ? round1((stalledMs / (stalledSecs * 1000)) * 100) : null;

  const lastWindows = last[0]?.windows.map((window) => window.summary) ?? [];
  const lastFive = lastWindows.slice(-5);
  const leakLimit = settings.thresholds.leakTrendMbPerMin ?? DEFAULT_LEAK_TREND_MB_PER_MIN;
  const trend = median(lastFive.map((summary) => summary.heapTrend_mbpm));
  const peak = distribution(windows.map((summary) => summary.heapPk_mb))?.max;

  const share = shareOf(windows, settings);
  const sessionVerdicts = ordered
    .map((session) =>
      shareOf(
        session.windows.map((w) => w.summary),
        settings,
      ),
    )
    .filter((item): item is BottleneckShare => item !== null);
  const deviceSessions = sessionVerdicts.filter(
    (item) => item.device > item.server && item.device > item.network,
  ).length;

  const inp75 = percentile(
    windows.map((summary) => summary.inp75_ms),
    75,
  );
  const fps = median(windows.map((summary) => summary.fps));

  const health: UserHealth = {
    user,
    objectIds: [...new Set(ordered.map((session) => session.objectId))],
    sessions: ordered.length,
    windows: windows.length,
    versions: [...new Set(ordered.map((session) => session.version))],
    profile: {
      os: latestDevice?.os ?? null,
      browser: latestDevice?.br
        ? `${latestDevice.br}${latestDevice.brv ? ` ${latestDevice.brv}` : ""}`
        : null,
      cores: latestDevice?.cpu ?? null,
      ramGb: latestDevice?.ram_gb ?? null,
      // Browsers cap the reported RAM at 8 GB, so 8 or more is a floor even when the flag was lost.
      ramCapped:
        isFlagOn(rawField(latestDevice, "ramCap")) || (latestDevice?.ram_gb ?? 0) >= RAM_CAP_GB,
      gpu: latestDevice?.gpu ?? null,
      gpuClass: latestDevice?.gpuCls ?? null,
      gpuTier: gpuTierOf(latestDevice?.gpu, latestDevice?.gpuCls),
      mobile: latestDevice?.mob ?? null,
      screen:
        latestDevice?.scrW !== undefined && latestDevice.scrH !== undefined
          ? `${latestDevice.scrW}x${latestDevice.scrH}`
          : null,
    },
    collection: collectionOf(last),
    load: last.find((session) => session.load)?.load ?? null,
    deviceClass: deviceClass ?? null,
    deviceClassConfidence: classConfidence,
    benchmark: {
      index: orNull(benchIndex),
      driftPct: orNull(driftPct),
      cpuContention: contention ?? (driftPct === undefined ? null : false),
    },
    memory: {
      peakMb: orNull(peak),
      trendMbPerMin: orNull(trend),
      leakSuspected:
        lastFive.length >= 5 && trend !== undefined
          ? lastFive.every(
              (summary) =>
                summary.heapTrend_mbpm !== undefined && summary.heapTrend_mbpm >= leakLimit,
            )
          : null,
    },
    stalled: {
      pctOfTime: stalledPct,
      msPerMinute: orNull(median(windows.map((summary) => stalledMsPerMinute(summary)))),
    },
    inp: {
      p75Ms: orNull(inp75),
      p95Ms: orNull(
        percentile(
          windows.map((summary) => summary.inp95_ms),
          95,
        ),
      ),
    },
    fps: fps === undefined ? null : round1(fps),
    extras: extrasOf(windows),
    network: {
      rttMs: orNull(median(windows.map((summary) => summary.rtt_ms))),
      probeMs: orNull(median(windows.map((summary) => summary.probe_ms))),
    },
    bottleneck: share,
    deviceBottleneckSessionsPct:
      sessionVerdicts.length === 0 ? null : round1((deviceSessions / sessionVerdicts.length) * 100),
    culprits: topCulprits(windows, 3),
    slowActions: slowActionsOf(windows),
    costPerRows: costPerRows(rowSamplesOf(windows)),
    baseline: baselineOf(windows, settings),
    score: null,
  };
  health.score = fleetScore(
    {
      stalledPct: health.stalled.pctOfTime,
      inp75: health.inp.p75Ms,
      deviceSharePct: share?.device ?? null,
      deviceClass: health.deviceClass,
      fps: health.fps,
    },
    settings.fleetScoreWeights,
  );
  return health;
}

/** One report per user, worst first (no score last, ties by user). */
export function analyzeFleet(
  sessions: readonly DeviceSession[],
  settings: DeviceSettings,
): UserHealth[] {
  return [...groupByUser(sessions)]
    .map(([user, group]) => analyzeUser(user, group, settings))
    .sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || a.user.localeCompare(b.user));
}

/** An alert with the user it fired for. */
export type UserAlert = HealthAlert & { user: string };

/** Evaluates the alert rules per user over the sessions in time order. */
export function alertsOf(
  sessions: readonly DeviceSession[],
  rules: AlertRuleOverrides,
): UserAlert[] {
  const out: UserAlert[] = [];
  for (const [user, group] of groupByUser(sessions)) {
    const samples = group.flatMap((session) =>
      [...session.windows]
        .sort((a, b) => a.at - b.at)
        .map((window) => ({
          sessionId: session.sessionId,
          summary: window.summary,
        })),
    );
    for (const alert of evaluateAlerts(samples, rules)) {
      out.push({ ...alert, user });
    }
  }
  return out.sort(
    (a, b) =>
      Number(b.severity === "critical") - Number(a.severity === "critical") ||
      a.user.localeCompare(b.user) ||
      a.rule.localeCompare(b.rule),
  );
}

/** Version comparison over every window of every user, in time order. */
export function versionsOf(
  sessions: readonly DeviceSession[],
  settings: DeviceSettings,
): VersionReport {
  const summaries = sessions
    .flatMap((session) => session.windows)
    .sort((a, b) => a.at - b.at)
    .map((window) => window.summary);
  return compareVersions(summaries, settings.thresholds.versionCompare);
}

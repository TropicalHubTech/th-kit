/**
 * Calibration: turns the real distribution of the fleet into proposed
 * device thresholds, in the shape of the `device` block of
 * `th-audit.config.json`. Pure: no network, no clock, no file.
 */
import { distribution, percentile } from "../core/index.ts";
import type { DeviceSession } from "./device-model.ts";

/** Fewer sessions than this and the distribution says nothing about the fleet. */
export const MIN_CALIBRATION_SESSIONS = 30;

/** Fewer values than this and a signal is left out (it is listed as lacking samples). */
export const MIN_SIGNAL_SAMPLES = 20;

/** Percentiles of one signal. */
export type SignalDistribution = {
  n: number;
  p50: number;
  p75: number;
  p90: number;
  p95: number;
};

/** The signals the calibration reads, by the name shown to people. */
export type CalibrationSignals = {
  inp75Ms: SignalDistribution | null;
  longTaskP95Ms: SignalDistribution | null;
  stalledMsPerMin: SignalDistribution | null;
  apiP95Ms: SignalDistribution | null;
  serverP50Ms: SignalDistribution | null;
  fps: SignalDistribution | null;
  heapPeakMb: SignalDistribution | null;
  heapTrendMbPerMin: SignalDistribution | null;
  cores: SignalDistribution | null;
  benchIndex: SignalDistribution | null;
};

/** The part of `th-audit.config.json` the calibration proposes. */
export type DeviceProposal = {
  device: {
    thresholds?: {
      bottleneck?: {
        inp75HighMs?: number;
        fpsLow?: number;
        serverSlowMs?: number;
      };
      deviceClass?: {
        cores?: { a: number; b: number; c: number };
        bench?: { a: number; b: number; c: number };
      };
      leakTrendMbPerMin?: number;
    };
    alertRules?: {
      inpStreak?: { limitMs: number };
      stalledTime?: { limitMsPerMin: number };
      memoryLeak?: { trendMbPerMin: number };
    };
  };
};

/** Why nothing was proposed, or which signals were skipped. */
export type CalibrationResult = {
  signals: CalibrationSignals;
  /** Sessions with at least one window. */
  sessions: number;
  /** Present when the data is not enough to propose anything. */
  insufficient: string | null;
  /** Signals left out for lack of samples. */
  skipped: string[];
  proposal: DeviceProposal;
};

const SIGNAL_LABELS: Record<keyof CalibrationSignals, string> = {
  inp75Ms: "latência de entrada (INP p75)",
  longTaskP95Ms: "tarefas longas (p95)",
  stalledMsPerMin: "tempo travado por minuto",
  apiP95Ms: "tempo de chamada (p95)",
  serverP50Ms: "tempo no servidor (p50)",
  fps: "quadros por segundo",
  heapPeakMb: "pico de memória",
  heapTrendMbPerMin: "tendência de memória",
  cores: "núcleos de CPU",
  benchIndex: "índice de benchmark",
};

/** Names shown to people for each signal. */
export const signalLabel = (name: keyof CalibrationSignals): string => SIGNAL_LABELS[name];

function describe(values: readonly (number | undefined)[]): SignalDistribution | null {
  const finite = values.filter(
    (value): value is number => typeof value === "number" && Number.isFinite(value),
  );
  if (finite.length < MIN_SIGNAL_SAMPLES) return null;
  const base = distribution(finite);
  if (!base) return null;
  return {
    n: base.n,
    p50: base.p50,
    p75: base.p75,
    p90: percentile(finite, 90) as number,
    p95: base.p95,
  };
}

const roundTo = (value: number, step: number): number => Math.round(value / step) * step;

/**
 * Reads the sessions, describes each signal and proposes limits that flag
 * roughly the worst tail of what this fleet really does: the INP and stall
 * limits at the p90 / p95, the frame-rate floor at the p10, device-class cuts
 * at the quartiles of cores and benchmark. A signal with too few values is
 * skipped; with too few sessions, or `partial` data, nothing is proposed.
 */
export function calibrate(
  sessions: readonly DeviceSession[],
  options: { partial?: boolean } = {},
): CalibrationResult {
  const windows = sessions.flatMap((session) => session.windows.map((window) => window.summary));
  const used = sessions.filter((session) => session.windows.length > 0).length;
  const stalled = windows.map((summary) =>
    summary.lt_ms !== undefined && summary.secs ? (summary.lt_ms / summary.secs) * 60 : undefined,
  );
  const latest = (pick: (session: DeviceSession) => number | undefined) => sessions.map(pick);
  const signals: CalibrationSignals = {
    inp75Ms: describe(windows.map((summary) => summary.inp75_ms)),
    longTaskP95Ms: describe(windows.map((summary) => summary.ltP95_ms)),
    stalledMsPerMin: describe(stalled),
    apiP95Ms: describe(windows.map((summary) => summary.api95_ms)),
    serverP50Ms: describe(windows.map((summary) => summary.srv50_ms)),
    fps: describe(windows.map((summary) => summary.fps)),
    heapPeakMb: describe(windows.map((summary) => summary.heapPk_mb)),
    heapTrendMbPerMin: describe(windows.map((summary) => summary.heapTrend_mbpm)),
    cores: describe(latest((session) => session.device?.cpu)),
    benchIndex: describe(latest((session) => session.bench?.idx)),
  };
  const skipped = (Object.keys(signals) as Array<keyof CalibrationSignals>)
    .filter((name) => signals[name] === null)
    .map(signalLabel);
  const empty: CalibrationResult = {
    signals,
    sessions: used,
    insufficient: null,
    skipped,
    proposal: { device: {} },
  };
  if (options.partial) {
    return {
      ...empty,
      insufficient:
        "a leitura ficou incompleta (busca cortada ou objetos ilegíveis); calibrar com dado parcial distorce os limites.",
    };
  }
  if (used < MIN_CALIBRATION_SESSIONS) {
    return {
      ...empty,
      insufficient: `só ${used} ${used === 1 ? "sessão tem" : "sessões têm"} janelas de saúde no período; o mínimo é ${MIN_CALIBRATION_SESSIONS}.`,
    };
  }

  const proposal: DeviceProposal = { device: {} };
  const thresholds: NonNullable<DeviceProposal["device"]["thresholds"]> = {};
  const alertRules: NonNullable<DeviceProposal["device"]["alertRules"]> = {};
  const bottleneck: NonNullable<NonNullable<DeviceProposal["device"]["thresholds"]>["bottleneck"]> =
    {};

  if (signals.inp75Ms) {
    // "Slow" is the worst tenth of the windows, never better than the web "good" bar.
    bottleneck.inp75HighMs = Math.max(200, roundTo(signals.inp75Ms.p90, 10));
    // An alert needs a streak of sessions, so it sits higher: the p95.
    alertRules.inpStreak = {
      limitMs: Math.max(bottleneck.inp75HighMs, roundTo(signals.inp75Ms.p95, 50)),
    };
  }
  if (signals.fps) {
    const floor = percentile(
      windows.map((summary) => summary.fps),
      10,
    );
    if (floor !== undefined) bottleneck.fpsLow = Math.max(1, Math.round(floor));
  }
  if (signals.serverP50Ms) {
    bottleneck.serverSlowMs = Math.max(100, roundTo(signals.serverP50Ms.p90, 50));
  }
  if (Object.keys(bottleneck).length > 0) thresholds.bottleneck = bottleneck;
  if (signals.stalledMsPerMin) {
    alertRules.stalledTime = {
      limitMsPerMin: Math.max(1000, roundTo(signals.stalledMsPerMin.p95, 500)),
    };
  }
  if (signals.heapTrendMbPerMin) {
    const trend = Math.max(1, Math.round(signals.heapTrendMbPerMin.p95 * 10) / 10);
    thresholds.leakTrendMbPerMin = trend;
    alertRules.memoryLeak = { trendMbPerMin: trend };
  }
  const cuts = (
    values: readonly (number | undefined)[],
  ): { a: number; b: number; c: number } | undefined => {
    const finite = values.filter((value): value is number => typeof value === "number");
    const a = percentile(finite, 75);
    const b = percentile(finite, 50);
    const c = percentile(finite, 25);
    return a === undefined || b === undefined || c === undefined ? undefined : { a, b, c };
  };
  const deviceClass: NonNullable<
    NonNullable<DeviceProposal["device"]["thresholds"]>["deviceClass"]
  > = {};
  if (signals.cores) {
    const found = cuts(latest((session) => session.device?.cpu));
    if (found) deviceClass.cores = found;
  }
  if (signals.benchIndex) {
    const found = cuts(latest((session) => session.bench?.idx));
    if (found) deviceClass.bench = found;
  }
  if (Object.keys(deviceClass).length > 0) thresholds.deviceClass = deviceClass;
  if (Object.keys(thresholds).length > 0) proposal.device.thresholds = thresholds;
  if (Object.keys(alertRules).length > 0) proposal.device.alertRules = alertRules;
  return { ...empty, proposal };
}

type Json = Record<string, unknown>;

const isRecord = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Merges `proposal` over `existing` key by key: objects are merged deeply,
 * a value of the proposal replaces the same key, and every key the proposal
 * does not mention (comments included) stays as it was.
 */
export function mergeConfig(existing: Json, proposal: Json): Json {
  const merged: Json = { ...existing };
  for (const [key, value] of Object.entries(proposal)) {
    const current = merged[key];
    merged[key] = isRecord(current) && isRecord(value) ? mergeConfig(current, value) : value;
  }
  return merged;
}

/**
 * Who is slowing the screen: the device, the network or the server. A
 * deterministic score of evidence, written as a table in `docs/device-health.md`.
 */
import { round2 } from "./numbers.ts";
import type { Bottleneck, HealthSummary } from "./schema.ts";

/** Limits of `classifyBottleneck`. */
export type BottleneckThresholds = {
  /** Windows shorter than this many seconds are not judged. */
  minSecs: number;
  /** Distinct signals that must be present to judge. */
  minSignals: number;
  /** Blocked share of the minute, percent, from which the device is suspected. */
  stalledPctHigh: number;
  /** INP p75 in ms from which interactions are slow. */
  inp75HighMs: number;
  /** Frames per second at or below which the screen is not fluid. */
  fpsLow: number;
  /** Device time must be at least this many times the server time to dominate. */
  deviceRatio: number;
  /** Device time p50 in ms below which it never dominates. */
  deviceMinMs: number;
  /** Server time p50 in ms from which the server is slow. */
  serverSlowMs: number;
  /** TTFB in ms from which the first byte is slow. */
  ttfbHighMs: number;
  /** RTT in ms from which the network is slow. */
  rttHighMs: number;
  /** Downlink in Mbps at or below which the link is slow. */
  downlinkLowMbps: number;
  /** Connection types that count as a slow link. */
  slowNetTypes: readonly string[];
  /** Probe p50 in ms at or below which the server is answering fast. */
  probeFastMs: number;
  /** Probe p50 in ms from which the path to the server is slow. */
  probeSlowMs: number;
  /** Weight of the probe evidence. */
  probeWeight: number;
  /** Heap headroom in percent at or below which the browser's heap is under pressure. */
  heapHeadroomLowPct: number;
  /** Heap growth in MB per minute from which a low headroom counts as pressure (it is still growing). */
  heapGrowthMbPerMin: number;
  /** Weight of the heap pressure evidence (device). */
  heapPressureWeight: number;
  /** Share of the observed window, percent, with the CPU in `serious` or `critical` from which the pressure counts as sustained. */
  cpuPressSustainedPct: number;
  /** Weight of sustained CPU pressure with a server that is not slow (device): direct evidence, same weight as the probe. */
  cpuPressureWeight: number;
  /** Score the winner needs. */
  minScore: number;
  /** Lead over the runner-up the winner needs; a tie is `indeterminate`. */
  minMargin: number;
};

/** Default limits, see the table in `docs/device-health.md`. */
export const defaultBottleneckThresholds: BottleneckThresholds = {
  minSecs: 20,
  minSignals: 2,
  stalledPctHigh: 10,
  inp75HighMs: 200,
  fpsLow: 30,
  deviceRatio: 1.5,
  deviceMinMs: 200,
  serverSlowMs: 800,
  ttfbHighMs: 800,
  rttHighMs: 300,
  downlinkLowMbps: 1.5,
  slowNetTypes: ["slow-2g", "2g", "3g"],
  probeFastMs: 300,
  probeSlowMs: 800,
  probeWeight: 3,
  heapHeadroomLowPct: 15,
  heapGrowthMbPerMin: 1,
  heapPressureWeight: 2,
  cpuPressSustainedPct: 50,
  cpuPressureWeight: 3,
  minScore: 2,
  minMargin: 1,
};

/**
 * Room left in the heap at the worst point of a window, percent. Uses
 * `heapHeadroom_pct` when the line has it, and falls back to peak over limit
 * for older records; `undefined` without a limit.
 */
export function heapHeadroomOf(
  window: Pick<Partial<HealthSummary>, "heapHeadroom_pct" | "heapPk_mb" | "heapLim_mb">,
): number | undefined {
  if (window.heapHeadroom_pct !== undefined) return window.heapHeadroom_pct;
  const { heapPk_mb: peak, heapLim_mb: limit } = window;
  if (peak === undefined || limit === undefined || limit <= 0) return undefined;
  return Math.min(100, Math.max(0, Math.round(100 - (peak / limit) * 100)));
}

/** Verdict of `classifyBottleneck`. */
export type BottleneckResult = {
  bottleneck: Bottleneck;
  /** 0 to 1: `score / (score + runnerUp + 1)`; 0 when indeterminate. */
  confidence: number;
  /** Codes of the evidence that counted, in the order they were checked. */
  reasons: string[];
  /** Score of each hypothesis. */
  scores: { device: number; network: number; server: number };
};

const NO_VERDICT = (reasons: string[]): BottleneckResult => ({
  bottleneck: "indeterminate",
  confidence: 0,
  reasons,
  scores: { device: 0, network: 0, server: 0 },
});

/**
 * Judges one window. Evidence adds points to a hypothesis (see
 * `defaultBottleneckThresholds`); the best hypothesis wins when it reaches
 * `minScore` and leads by `minMargin`. Too short a window, fewer than
 * `minSignals` signals, or a tie give `indeterminate` with confidence 0. The
 * probe is direct evidence and weighs `probeWeight` (3), more than any single
 * threshold (1 or 2).
 *
 * @example
 * classifyBottleneck({ secs: 60, lt_ms: 12000, srv50_ms: 120, dev50_ms: 600 }).bottleneck // 'device'
 */
export function classifyBottleneck(
  window: Partial<HealthSummary>,
  overrides: Partial<BottleneckThresholds> = {},
): BottleneckResult {
  const limits = { ...defaultBottleneckThresholds, ...overrides };
  const secs = window.secs;
  if (secs !== undefined && secs < limits.minSecs) {
    return NO_VERDICT(["short_window"]);
  }
  const stalledPct =
    window.lt_ms !== undefined && secs !== undefined && secs > 0
      ? (window.lt_ms / (secs * 1000)) * 100
      : undefined;
  const signals = [
    stalledPct,
    window.inp75_ms,
    window.fps,
    window.srv50_ms,
    window.dev50_ms,
    window.ttfb_ms,
    window.rtt_ms,
    window.down_mbps ?? window.net,
    window.probe_ms,
    window.cpuPress,
  ].filter((signal) => signal !== undefined).length;
  if (signals < limits.minSignals) return NO_VERDICT(["insufficient_data"]);

  const scores = { device: 0, network: 0, server: 0 };
  const reasons: string[] = [];
  const add = (side: keyof typeof scores, points: number, code: string): void => {
    scores[side] += points;
    reasons.push(code);
  };

  const stalledHigh = stalledPct !== undefined && stalledPct >= limits.stalledPctHigh;
  const inpHigh = window.inp75_ms !== undefined && window.inp75_ms >= limits.inp75HighMs;
  const fpsLow = window.fps !== undefined && window.fps <= limits.fpsLow;
  const rttHigh = window.rtt_ms !== undefined && window.rtt_ms >= limits.rttHighMs;
  const slowLink =
    (window.down_mbps !== undefined && window.down_mbps <= limits.downlinkLowMbps) ||
    (window.net !== undefined && limits.slowNetTypes.includes(window.net));
  const networkHigh = rttHigh || slowLink;
  const screenSlow = stalledHigh || inpHigh || fpsLow;

  if (stalledHigh) add("device", 2, "stalled_high");
  if (inpHigh) add("device", 1, "inp_high");
  if (fpsLow) add("device", 1, "fps_low");
  const server = window.srv50_ms;
  const device = window.dev50_ms;
  if (
    device !== undefined &&
    server !== undefined &&
    device >= limits.deviceMinMs &&
    device >= limits.deviceRatio * server
  ) {
    add("device", 2, "device_time_dominates");
  }
  if (server !== undefined && server >= limits.serverSlowMs) {
    add("server", 2, "server_slow");
  }
  if (
    server !== undefined &&
    device !== undefined &&
    server >= limits.deviceMinMs &&
    server >= limits.deviceRatio * device
  ) {
    add("server", 1, "server_time_dominates");
  }
  if (window.ttfb_ms !== undefined && window.ttfb_ms >= limits.ttfbHighMs) {
    if (networkHigh) add("network", 1, "ttfb_high_on_slow_link");
    else add("server", 1, "ttfb_high");
  }
  if (rttHigh) add("network", 2, "rtt_high");
  if (slowLink) add("network", 1, "slow_link");
  if (window.probe_ms !== undefined) {
    if (window.probe_ms <= limits.probeFastMs && screenSlow) {
      add("device", limits.probeWeight, "probe_fast_screen_slow");
    } else if (window.probe_ms >= limits.probeSlowMs) {
      add(
        networkHigh ? "network" : "server",
        limits.probeWeight,
        networkHigh ? "probe_slow_network" : "probe_slow",
      );
    }
  }

  // Sustained CPU pressure (Compute Pressure) while the path to the server is fine: the machine is the one that is busy.
  const serverNotSlow =
    (server === undefined || server < limits.serverSlowMs) &&
    (window.probe_ms === undefined || window.probe_ms < limits.probeSlowMs);
  if (
    (window.cpuPress === "serious" || window.cpuPress === "critical") &&
    window.cpuPressSer_pct !== undefined &&
    window.cpuPressSer_pct >= limits.cpuPressSustainedPct &&
    serverNotSlow
  ) {
    add("device", limits.cpuPressureWeight, "cpu_pressure_sustained");
  }

  // Heap pressure: little room left in the browser's heap and still growing; the device is the one that cannot cope.
  const headroom = heapHeadroomOf(window);
  if (
    headroom !== undefined &&
    headroom <= limits.heapHeadroomLowPct &&
    window.heapTrend_mbpm !== undefined &&
    window.heapTrend_mbpm >= limits.heapGrowthMbPerMin
  ) {
    add("device", limits.heapPressureWeight, "heap_pressure");
  }

  const ranked = (Object.entries(scores) as Array<[keyof typeof scores, number]>).sort(
    (a, b) => b[1] - a[1],
  );
  const [winner, score = 0] = ranked[0] ?? ["device", 0];
  const runnerUp = ranked[1]?.[1] ?? 0;
  if (score < limits.minScore || score - runnerUp < limits.minMargin) {
    return { ...NO_VERDICT(reasons), scores };
  }
  return {
    bottleneck: winner,
    confidence: round2(score / (score + runnerUp + 1)),
    reasons,
    scores,
  };
}

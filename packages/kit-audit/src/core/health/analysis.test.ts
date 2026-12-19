import { describe, expect, it } from "bun:test";
import {
  compareVersions,
  costPerRows,
  deviationFromBaseline,
  detectBenchDrift,
  evaluateAlerts,
  rowSamplesOf,
  shouldRunBench,
  topCulprits,
  userBaseline,
} from "./analysis.ts";
import type { HealthSummary } from "./schema.ts";

describe("costPerRows", () => {
  it("weights the blocked time by rows inside each band, edges going up", () => {
    const bands = costPerRows([
      { rows: 49, stalledMs: 49 },
      { rows: 50, stalledMs: 500 },
      { rows: 100, stalledMs: 1000 },
      { rows: 120, stalledMs: 2400 },
      { rows: 300, stalledMs: 9000 },
      { rows: 0, stalledMs: 5 },
    ]);
    expect(bands.map((band) => [band.band, band.n, band.msPer100Rows])).toEqual([
      ["0-50", 1, 100],
      ["50-100", 1, 1000],
      ["100-150", 2, 1545.5],
      ["150-250", 0, undefined],
      ["250+", 1, 3000],
    ]);
  });

  it("reads the samples from summaries that have both fields", () => {
    expect(rowSamplesOf([{ gridRows: 10, lt_ms: 5 }, { gridRows: 3 }, { lt_ms: 1 }])).toEqual([
      { rows: 10, stalledMs: 5 },
    ]);
  });
});

describe("benchmark drift", () => {
  const run = (at: number, index: number, quiet = true) => ({
    at,
    index,
    quiet,
  });

  it("flags contention when a quiet run falls far below the earlier ones", () => {
    expect(detectBenchDrift([run(3, 50), run(1, 100), run(2, 104)])).toEqual({
      benchDrift_pct: -51,
      cpuContention: true,
    });
  });

  it("does not blame the CPU when the tab was busy or the fall is small, and needs two runs", () => {
    expect(detectBenchDrift([run(1, 100), run(2, 40, false)])?.cpuContention).toBe(false);
    expect(detectBenchDrift([run(1, 100), run(2, 90)])).toEqual({
      benchDrift_pct: -10,
      cpuContention: false,
    });
    expect(detectBenchDrift([run(1, 100)])).toBeUndefined();
  });

  it("runs the benchmark at most once an hour and only when idle", () => {
    const now = 10_000_000;
    expect(shouldRunBench({ now, isIdle: true })).toBe(true);
    expect(shouldRunBench({ now, isIdle: false })).toBe(false);
    expect(shouldRunBench({ now, lastRunAt: now - 3_599_999, isIdle: true })).toBe(false);
    expect(shouldRunBench({ now, lastRunAt: now - 3_600_000, isIdle: true })).toBe(true);
  });
});

describe("topCulprits", () => {
  it("adds the scripts across summaries and lists the heaviest three", () => {
    const culprits = topCulprits([
      {
        loafTop: [
          { name: "a.js", ms: 100 },
          { name: "b.js", ms: 300 },
        ],
      },
      {
        loafTop: [
          { name: "a.js", ms: 250 },
          { name: "c.js", ms: 10 },
          { name: "d.js", ms: 5 },
        ],
      },
    ]);
    expect(culprits).toEqual([
      { name: "a.js", totalMs: 350, windows: 2 },
      { name: "b.js", totalMs: 300, windows: 1 },
      { name: "c.js", totalMs: 10, windows: 1 },
    ]);
  });
});

describe("compareVersions", () => {
  const windows = (
    appV: string,
    inp: number,
    lt: number,
    fps: number,
    bn: NonNullable<HealthSummary["bn"]>,
    count = 4,
  ) =>
    Array.from({ length: count }, (): HealthSummary => ({
      appV,
      secs: 60,
      inp75_ms: inp,
      lt_ms: lt,
      fps,
      bn,
    }));

  it("says worse when INP, blocked time and the device share all got worse", () => {
    const report = compareVersions([
      ...windows("1.0", 200, 1000, 55, "server"),
      ...windows("1.1", 400, 6000, 30, "device"),
    ]);
    expect(report.versions.map((v) => v.version)).toEqual(["1.0", "1.1"]);
    expect(report.comparisons[0]).toMatchObject({
      from: "1.0",
      to: "1.1",
      enough: true,
      verdict: "worse",
      deltas: {
        inp75_p75: 200,
        stallPerMin_p75: 5000,
        fps_p50: -25,
        deviceBottleneck_pct: 100,
      },
    });
  });

  it("says better for lower INP and higher fps, and same for small changes", () => {
    expect(
      compareVersions([
        ...windows("1", 400, 3000, 30, "device"),
        ...windows("2", 200, 3000, 55, "device"),
      ]).comparisons[0]?.verdict,
    ).toBe("better");
    expect(
      compareVersions([
        ...windows("1", 200, 1000, 55, "device"),
        ...windows("2", 210, 1100, 54, "device"),
      ]).comparisons[0]?.verdict,
    ).toBe("same");
  });

  it("does not judge a version with too few windows", () => {
    const report = compareVersions([
      ...windows("1", 200, 1000, 55, "device", 2),
      ...windows("2", 900, 9000, 10, "device", 2),
    ]);
    expect(report.comparisons[0]).toMatchObject({
      enough: false,
      verdict: "same",
    });
  });
});

describe("user baseline", () => {
  const usual = Array.from({ length: 9 }, (_, index): HealthSummary => ({
    secs: 60,
    inp75_ms: 190 + index * 5,
    fps: 58,
    lt_ms: 600,
  }));

  it("needs enough samples and uses the median and MAD", () => {
    expect(userBaseline(usual.slice(0, 4))).toEqual({});
    const baseline = userBaseline(usual);
    expect(baseline.inp75_ms).toEqual({ median: 210, mad: 10, n: 9 });
    expect(baseline.stallPerMin_ms?.median).toBe(600);
  });

  it("says worse than usual with a robust z that outliers cannot distort", () => {
    const baseline = userBaseline([...usual, { secs: 60, inp75_ms: 5000, fps: 58, lt_ms: 600 }]);
    expect(baseline.inp75_ms?.median).toBe(212.5);
    const worse = deviationFromBaseline({ secs: 60, inp75_ms: 600, fps: 20, lt_ms: 600 }, baseline);
    expect(worse.worseThanUsual).toBe(true);
    expect(worse.worst?.z).toBeGreaterThan(3.5);
    expect(worse.metrics.fps?.z).toBeGreaterThan(0);
    const normal = deviationFromBaseline(
      { secs: 60, inp75_ms: 215, fps: 57, lt_ms: 640 },
      baseline,
    );
    expect(normal.worseThanUsual).toBe(false);
    expect(deviationFromBaseline({ fps: 1 }, {})).toEqual({
      metrics: {},
      worseThanUsual: false,
    });
  });
});

describe("evaluateAlerts", () => {
  const sample = (sessionId: string, summary: HealthSummary) => ({
    sessionId,
    summary,
  });

  it("alerts when INP p75 is above the limit in three sessions in a row", () => {
    const samples = ["a", "b", "c"].map((id) => sample(id, { inp75_ms: 650 }));
    expect(evaluateAlerts(samples)).toEqual([
      {
        rule: "inp-streak",
        severity: "warning",
        evidence: { sessions: 3, limit_ms: 500, worstMedian_ms: 650 },
      },
    ]);
    expect(
      evaluateAlerts([
        sample("a", { inp75_ms: 650 }),
        sample("b", { inp75_ms: 100 }),
        sample("c", { inp75_ms: 650 }),
      ]),
    ).toEqual([]);
    expect(
      evaluateAlerts([
        sample("a", { inp75_ms: 1200 }),
        sample("b", { inp75_ms: 1300 }),
        sample("c", { inp75_ms: 1100 }),
      ])[0]?.severity,
    ).toBe("critical");
  });

  it("alerts on blocked time per minute over the last windows", () => {
    const windows = Array.from({ length: 3 }, () => sample("a", { secs: 60, lt_ms: 9000 }));
    expect(evaluateAlerts(windows)[0]).toMatchObject({
      rule: "stalled-time",
      severity: "warning",
    });
    expect(
      evaluateAlerts(windows.map(() => sample("a", { secs: 60, lt_ms: 16_000 })))[0]?.severity,
    ).toBe("critical");
    expect(evaluateAlerts(windows.map(() => sample("a", { secs: 60, lt_ms: 2000 })))).toEqual([]);
  });

  it("alerts on a leaking heap, critical near the limit", () => {
    const leaking = Array.from({ length: 5 }, () =>
      sample("a", { heapTrend_mbpm: 8, heapPk_mb: 1900, heapLim_mb: 2048 }),
    );
    expect(evaluateAlerts(leaking)[0]).toMatchObject({
      rule: "memory-leak",
      severity: "critical",
    });
    const mild = Array.from({ length: 5 }, () =>
      sample("a", { heapTrend_mbpm: 4, heapPk_mb: 300, heapLim_mb: 2048 }),
    );
    expect(evaluateAlerts(mild)[0]?.severity).toBe("warning");
    expect(evaluateAlerts(mild, { memoryLeak: { enabled: false } })).toEqual([]);
    expect(evaluateAlerts(mild.slice(0, 4))).toEqual([]);
  });

  it("alerts on heap pressure: little headroom and still growing, critical at the very edge", () => {
    const windows = (headroom: number, trend: number) =>
      Array.from({ length: 3 }, () =>
        sample("a", { heapHeadroom_pct: headroom, heapTrend_mbpm: trend }),
      );
    expect(evaluateAlerts(windows(12, 2))[0]).toMatchObject({
      rule: "heap-pressure",
      severity: "warning",
      evidence: { headroom_pct: 12 },
    });
    expect(evaluateAlerts(windows(4, 2))[0]?.severity).toBe("critical");
    expect(evaluateAlerts(windows(40, 2))).toEqual([]);
    expect(evaluateAlerts(windows(12, 0))).toEqual([]);
    expect(evaluateAlerts(windows(12, 2), { heapPressure: { headroomPct: 10 } })).toEqual([]);
    expect(evaluateAlerts(windows(12, 2), { heapPressure: { enabled: false } })).toEqual([]);
  });
});

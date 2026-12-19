import { describe, expect, it } from "bun:test";
import { classifyBottleneck, defaultBottleneckThresholds } from "./bottleneck.ts";

describe("classifyBottleneck", () => {
  it.each([
    [
      "blocked time and a fast server mean the device",
      { secs: 60, lt_ms: 12_000, srv50_ms: 120, dev50_ms: 600 },
      "device",
    ],
    [
      "a slow server without blocking means the server",
      { secs: 60, lt_ms: 300, srv50_ms: 2000, ttfb_ms: 1500, rtt_ms: 50 },
      "server",
    ],
    [
      "a high RTT and a low downlink mean the network",
      { secs: 60, rtt_ms: 600, down_mbps: 0.8, ttfb_ms: 1200 },
      "network",
    ],
    [
      "a fast probe and a slow screen mean the device",
      { secs: 60, probe_ms: 90, inp75_ms: 450 },
      "device",
    ],
    [
      "a slow probe on a good link means the server",
      { secs: 60, probe_ms: 2500, rtt_ms: 40 },
      "server",
    ],
    [
      "a slow probe on a slow link means the network",
      { secs: 60, probe_ms: 2500, rtt_ms: 700, inp75_ms: 50 },
      "network",
    ],
  ] as const)("%s", (_name, window, expected) => {
    expect(classifyBottleneck(window).bottleneck).toBe(expected);
  });

  it("is indeterminate with a short window, with too little data and on a tie", () => {
    expect(classifyBottleneck({ secs: 10, lt_ms: 9000, inp75_ms: 900 })).toMatchObject({
      bottleneck: "indeterminate",
      confidence: 0,
      reasons: ["short_window"],
    });
    expect(classifyBottleneck({ secs: 60, lt_ms: 9000 }).reasons).toEqual(["insufficient_data"]);
    // 2 points for the device and 2 for the server: nobody wins.
    expect(
      classifyBottleneck({
        secs: 60,
        lt_ms: 9000,
        inp75_ms: 100,
        srv50_ms: 1000,
      }),
    ).toMatchObject({ bottleneck: "indeterminate", confidence: 0 });
    expect(classifyBottleneck({ secs: 60, fps: 58, inp75_ms: 80 }).bottleneck).toBe(
      "indeterminate",
    );
  });

  it("weighs the probe more than any single threshold", () => {
    const window = {
      secs: 60,
      inp75_ms: 450,
      fps: 20,
      srv50_ms: 900,
      probe_ms: 80,
    };
    // Thresholds alone: device 2 (inp, fps) vs server 2 (server slow) is a tie.
    expect(classifyBottleneck({ ...window, probe_ms: undefined } as never).bottleneck).toBe(
      "indeterminate",
    );
    expect(classifyBottleneck(window)).toMatchObject({ bottleneck: "device" });
  });

  it("counts heap pressure (little headroom and still growing) as device evidence", () => {
    const window = { secs: 60, inp75_ms: 450, fps: 55, heapHeadroom_pct: 8 };
    const growing = classifyBottleneck({ ...window, heapTrend_mbpm: 12 });
    expect(growing.reasons).toContain("heap_pressure");
    expect(growing.scores.device).toBe(3);
    // Low headroom that is not growing, or growth with room to spare, is not pressure.
    expect(classifyBottleneck({ ...window, heapTrend_mbpm: 0 }).reasons).not.toContain(
      "heap_pressure",
    );
    expect(
      classifyBottleneck({
        ...window,
        heapHeadroom_pct: 60,
        heapTrend_mbpm: 12,
      }).reasons,
    ).not.toContain("heap_pressure");
    // Older records have no headroom field: peak over limit stands in.
    expect(
      classifyBottleneck({
        secs: 60,
        inp75_ms: 450,
        fps: 55,
        heapPk_mb: 1900,
        heapLim_mb: 2048,
        heapTrend_mbpm: 12,
      }).reasons,
    ).toContain("heap_pressure");
    expect(
      classifyBottleneck({ ...window, heapTrend_mbpm: 12 }, { heapHeadroomLowPct: 5 }).reasons,
    ).not.toContain("heap_pressure");
  });

  it("counts sustained CPU pressure as strong device evidence unless the server is slow", () => {
    const window = {
      secs: 60,
      cpuPress: "serious",
      cpuPressSer_pct: 70,
      srv50_ms: 150,
    } as const;
    const result = classifyBottleneck(window);
    expect(result).toMatchObject({ bottleneck: "device" });
    expect(result.reasons).toContain("cpu_pressure_sustained");
    // It weighs as much as the probe (3), more than any single threshold.
    expect(result.scores.device).toBe(defaultBottleneckThresholds.cpuPressureWeight);
    // A slow server, or a slow probe, takes the pressure out of the argument.
    expect(classifyBottleneck({ ...window, srv50_ms: 2000 }).reasons).not.toContain(
      "cpu_pressure_sustained",
    );
    expect(classifyBottleneck({ ...window, probe_ms: 2500 }).reasons).not.toContain(
      "cpu_pressure_sustained",
    );
    // Short blips and mild states are not "sustained".
    expect(classifyBottleneck({ ...window, cpuPressSer_pct: 20 }).reasons).not.toContain(
      "cpu_pressure_sustained",
    );
    expect(classifyBottleneck({ ...window, cpuPress: "fair" }).reasons).not.toContain(
      "cpu_pressure_sustained",
    );
  });

  it("reports the confidence as score over score plus runner-up plus one", () => {
    const result = classifyBottleneck({
      secs: 60,
      lt_ms: 12_000,
      srv50_ms: 120,
      dev50_ms: 600,
    });
    expect(result.scores.device).toBe(4);
    expect(result.confidence).toBe(0.8);
  });

  it("accepts overrides of the limits", () => {
    const window = { secs: 60, lt_ms: 3600, inp75_ms: 250 };
    expect(classifyBottleneck(window).bottleneck).toBe("indeterminate");
    expect(classifyBottleneck(window, { stalledPctHigh: 5 }).bottleneck).toBe("device");
    expect(defaultBottleneckThresholds.stalledPctHigh).toBe(10);
  });
});

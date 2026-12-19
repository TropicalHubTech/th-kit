import { describe, expect, it } from "bun:test";
import {
  aggregateActions,
  applyRecordingMode,
  createMinuteAggregator,
  recordingModeAt,
} from "./aggregator.ts";

const START = 1_000_000;

describe("createMinuteAggregator", () => {
  it("closes a window with percentiles, counters and the verdict", () => {
    const agg = createMinuteAggregator({
      sessionStartedAt: START,
      appVersion: "2.1.0",
      recording: "full",
    });
    for (const ms of [60, 80, 400, 900]) agg.addLongTask(ms);
    for (const ms of [100, 300, 500, 900])
      agg.addInteraction({ durationMs: ms, type: "keydown", target: "qty" });
    agg.addFrames({
      frames: 300,
      slowFrames: 150,
      frozenFrames: 2,
      durationMs: 30_000,
    });
    for (let index = 0; index < 5; index += 1) {
      agg.addApiCall({ totalMs: 900, serverMs: 100, deviceMs: 700 });
    }
    agg.addError("js");
    agg.addError("js");
    agg.addNetworkChange();
    agg.addSelfCost(12.4);
    const summary = agg.close(START + 60_000);
    expect(summary).toMatchObject({
      t0: 0,
      secs: 60,
      rec: "full",
      appV: "2.1.0",
      lt_n: 4,
      lt_ms: 1440,
      ltP50_ms: 80,
      ltP95_ms: 900,
      ltMax_ms: 900,
      inp50_ms: 300,
      inp75_ms: 500,
      worstEv: "keydown",
      worstTgt: "qty",
      worstEv_ms: 900,
      fps: 10,
      slowFr_pct: 50,
      frozen_n: 2,
      api_n: 5,
      srv50_ms: 100,
      dev50_ms: 700,
      calls_n: 5,
      jsErr_n: 2,
      netChg_n: 1,
      self_ms: 12,
    });
    expect(summary).not.toHaveProperty("rej_n");
  });

  it("reads a quiet minute as zero only for signals declared as watched", () => {
    const quiet = createMinuteAggregator({
      sessionStartedAt: START,
      recording: "full",
    });
    expect(quiet.close(START + 60_000)).not.toHaveProperty("lt_ms");
    const watched = createMinuteAggregator({
      sessionStartedAt: START,
      recording: "full",
    });
    watched.observe("longTasks");
    expect(watched.close(START + 60_000)).toMatchObject({ lt_n: 0, lt_ms: 0 });
  });

  it("computes the memory trend by least squares and needs enough span and samples", () => {
    const agg = createMinuteAggregator({
      sessionStartedAt: START,
      recording: "full",
    });
    for (let second = 0; second <= 60; second += 15) {
      agg.addMemory({
        at: START + second * 1000,
        usedMb: 100 + second,
        limitMb: 2048,
      });
    }
    expect(agg.close(START + 60_000)).toMatchObject({
      heapPk_mb: 160,
      heapAvg_mb: 130,
      heapLim_mb: 2048,
      heapTrend_mbpm: 60,
    });
    agg.addMemory({ at: START + 61_000, usedMb: 10 });
    agg.addMemory({ at: START + 62_000, usedMb: 99 });
    expect(agg.close(START + 120_000)).not.toHaveProperty("heapTrend_mbpm");
  });

  it("derives the heap headroom from the worst point against the limit, and omits it without a limit", () => {
    const agg = createMinuteAggregator({
      sessionStartedAt: START,
      recording: "full",
    });
    agg.addMemory({ at: START + 1000, usedMb: 400, limitMb: 2000 });
    agg.addMemory({ at: START + 30_000, usedMb: 1700, limitMb: 2000 });
    agg.addMemory({ at: START + 50_000, usedMb: 900, limitMb: 2000 });
    expect(agg.close(START + 60_000)).toMatchObject({
      heapPk_mb: 1700,
      heapHeadroom_pct: 15,
    });
    agg.addMemory({ at: START + 61_000, usedMb: 400 });
    expect(agg.close(START + 120_000)).not.toHaveProperty("heapHeadroom_pct");
  });

  it("keeps the heap headroom in `base` mode, where the limit itself is dropped", () => {
    const agg = createMinuteAggregator({ sessionStartedAt: START });
    agg.addMemory({ at: START + 1000, usedMb: 1900, limitMb: 2000 });
    const summary = agg.close(START + 60_000);
    expect(summary).toMatchObject({ heapHeadroom_pct: 5 });
    expect(summary).not.toHaveProperty("heapLim_mb");
  });

  it("sums scripts by clean file name, no URL and no query, and keeps the top three", () => {
    const agg = createMinuteAggregator({
      sessionStartedAt: START,
      recording: "full",
    });
    agg.addLoaf({
      durationMs: 300,
      scripts: [
        { name: "https://cdn.example.com/a/main.js?token=SECRET", ms: 200 },
        { name: "https://cdn.example.com/a/grid.js", ms: 90 },
        { name: "https://x.dev/tiny.js", ms: 1 },
      ],
    });
    agg.addLoaf({
      durationMs: 150,
      scripts: [
        { name: "/a/main.js?x=1", ms: 100 },
        { name: "/a/other.js", ms: 50 },
      ],
    });
    const summary = agg.close(START + 60_000);
    expect(summary?.loafTop).toEqual([
      { name: "main.js", ms: 300 },
      { name: "grid.js", ms: 90 },
      { name: "other.js", ms: 50 },
    ]);
    expect(JSON.stringify(summary)).not.toContain("SECRET");
  });

  it("starts the next window where the last one ended and refuses an empty one", () => {
    const agg = createMinuteAggregator({
      sessionStartedAt: START,
      recording: "full",
    });
    expect(agg.close(START + 400)).toBeNull();
    agg.addLongTask(80);
    expect(agg.close(START + 60_000)?.t0).toBe(0);
    expect(agg.close(START + 120_000)).toMatchObject({ t0: 60, secs: 60 });
  });

  it("takes only known snapshot keys and ignores bad samples", () => {
    const agg = createMinuteAggregator({
      sessionStartedAt: START,
      recording: "full",
    });
    agg.setSnapshot({ gridRows: 180, rtt_ms: 40, lt_ms: 99999 });
    agg.addLongTask(Number.NaN);
    agg.addLongTask(-3);
    const summary = agg.close(START + 60_000);
    expect(summary).toMatchObject({ gridRows: 180, rtt_ms: 40 });
    expect(summary).not.toHaveProperty("lt_ms");
  });

  it("records the probe and the named actions", () => {
    const agg = createMinuteAggregator({
      sessionStartedAt: START,
      recording: "full",
    });
    for (const ms of [90, 110, 5000]) agg.addProbe(ms);
    for (const ms of [100, 200, 300, 400]) agg.addSpan({ name: "add line", ms });
    agg.addSpan({ name: "save", ms: 2000 });
    const summary = agg.close(START + 60_000);
    expect(summary).toMatchObject({ probe_ms: 110, probeN: 3 });
    expect(summary?.actions).toEqual([
      { name: "save", ms: 2000, n: 1 },
      { name: "add_line", ms: 300, n: 4 },
    ]);
  });
});

describe("recording mode", () => {
  it("keeps only the base keys in base mode and everything in full mode", () => {
    const summary = { secs: 60, lt_ms: 5, lcpEl: "img", dom_n: 10, inp95_ms: 9 };
    expect(applyRecordingMode(summary, "base")).toEqual({ secs: 60, lt_ms: 5 });
    expect(applyRecordingMode(summary, "full")).toBe(summary);
  });

  it("writes the cost of the collector itself also in base mode", () => {
    const agg = createMinuteAggregator({
      sessionStartedAt: START,
      recording: "base",
    });
    agg.addSelfCost(12.4);
    expect(agg.close(START + 60_000)).toMatchObject({
      rec: "base",
      self_ms: 12,
    });
  });

  it("is full until the deadline and base after it", () => {
    expect(recordingModeAt(600, 599)).toBe("full");
    expect(recordingModeAt(600, 600)).toBe("base");
    expect(recordingModeAt(undefined, 0)).toBe("base");
  });

  it("falls back to base on its own when the full window ends", () => {
    const agg = createMinuteAggregator({
      sessionStartedAt: START,
      recording: "full",
      recUntil_s: 90,
    });
    agg.addInteraction({ durationMs: 400, type: "click" });
    expect(agg.close(START + 60_000)).toMatchObject({
      rec: "full",
      recUntil_s: 90,
      inp50_ms: 400,
    });
    agg.addInteraction({ durationMs: 400, type: "click" });
    const next = agg.close(START + 120_000);
    expect(next).toMatchObject({ rec: "base" });
    expect(next).not.toHaveProperty("inp50_ms");
  });
});

describe("aggregateActions", () => {
  it("takes the p75 per name, slowest first, ties by name, and cleans the names", () => {
    const spans = [
      { name: "b", ms: 100 },
      { name: "a", ms: 100 },
      { name: "c x", ms: 500 },
      { name: "d", ms: 50 },
      { name: "", ms: 9999 },
    ];
    expect(aggregateActions(spans, 3).map((action) => action.name)).toEqual(["c_x", "a", "b"]);
  });
});

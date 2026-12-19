import { describe, expect, it } from "bun:test";
import { MIN_CALIBRATION_SESSIONS, calibrate, mergeConfig } from "./calibrate.ts";
import type { DeviceSession } from "./device-model.ts";

function session(index: number, inp75: number): DeviceSession {
  return {
    user: `u${index}`,
    objectId: String(index),
    sessionId: `s${index}`,
    startMs: 0,
    version: "1.0.0",
    benchRuns: [],
    device: { cpu: 2 + (index % 4) * 2 },
    bench: { idx: 40 + index },
    windows: [{ at: 0, summary: { secs: 60, inp75_ms: inp75, fps: 20 + (index % 40) } }],
  };
}

const fleet = (size: number): DeviceSession[] =>
  Array.from({ length: size }, (_, index) => session(index, 100 + index * 10));

describe("calibrate", () => {
  it("proposes limits from the real percentiles", () => {
    const result = calibrate(fleet(40));
    expect(result.insufficient).toBeNull();
    // windows 100..490 ms: p90 is the 36th value, 450 ms; p95 the 38th, 470 ms (rounded to 50)
    expect(result.proposal.device.thresholds?.bottleneck?.inp75HighMs).toBe(450);
    expect(result.proposal.device.alertRules?.inpStreak?.limitMs).toBe(450);
    expect(result.signals.inp75Ms?.p50).toBe(290);
  });

  it("does not propose with too few sessions or with partial data", () => {
    const few = calibrate(fleet(MIN_CALIBRATION_SESSIONS - 1));
    expect(few.insufficient).toContain(String(MIN_CALIBRATION_SESSIONS));
    expect(few.proposal.device).toEqual({});
    const partial = calibrate(fleet(40), { partial: true });
    expect(partial.insufficient).not.toBeNull();
    expect(partial.proposal.device).toEqual({});
  });

  it("skips a signal that has too few values instead of guessing", () => {
    const result = calibrate(fleet(40));
    expect(result.signals.heapPeakMb).toBeNull();
    expect(result.proposal.device.thresholds?.leakTrendMbPerMin).toBeUndefined();
  });
});

describe("mergeConfig", () => {
  it("keeps every existing key, comments included, and overwrites only the proposed ones", () => {
    const merged = mergeConfig(
      {
        "//": "note",
        title: "App",
        device: {
          thresholds: {
            bottleneck: { fpsLow: 25, inp75HighMs: 999 },
            deviationZ: 3,
          },
          fleetScoreWeights: { fps: 5 },
        },
      },
      { device: { thresholds: { bottleneck: { inp75HighMs: 450 } } } },
    );
    expect(merged).toEqual({
      "//": "note",
      title: "App",
      device: {
        thresholds: {
          bottleneck: { fpsLow: 25, inp75HighMs: 450 },
          deviationZ: 3,
        },
        fleetScoreWeights: { fps: 5 },
      },
    });
  });
});

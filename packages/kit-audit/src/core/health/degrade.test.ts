import { describe, expect, it } from "bun:test";
import { HEALTH_DROP_ORDER, degradeHealthSummary } from "./degrade.ts";
import { applyRecordingMode } from "./aggregator.ts";
import { formatHealthLine, parseHealthLine } from "./lines.ts";
import { deviceHealthPtBR } from "../locale/pt-br.ts";
import { fullHealthSummary } from "./test-kit/fixtures.ts";

describe("degradeHealthSummary hard cut", () => {
  it("a summary with absurd 9-digit values still fits the line", () => {
    const huge = Object.fromEntries(
      Object.entries(fullHealthSummary).map(([key, value]) => [
        key,
        typeof value === "number" && key !== "t0" && key !== "secs" ? 999_999_999 : value,
      ]),
    ) as typeof fullHealthSummary;
    const line = formatHealthLine(huge, deviceHealthPtBR);
    expect(line.length).toBeLessThanOrEqual(300);
    expect(parseHealthLine(line)).toMatchObject({ bn: "device", secs: 60 });
  });
});

describe("degradeHealthSummary", () => {
  it("returns the same summary, unmarked, when it already fits", () => {
    const summary = { secs: 60, fps: 55 };
    expect(degradeHealthSummary(summary)).toBe(summary);
  });

  it("removes fields from least to most valuable and marks why", () => {
    const summary = { ...fullHealthSummary };
    const trimmed = degradeHealthSummary(summary, { maxChars: 250 });
    expect(trimmed.degraded).toBe("size");
    // What leaves is always a prefix of the drop order: the least valuable first.
    const present = HEALTH_DROP_ORDER.filter((key) => key in summary);
    const dropped = present.filter((key) => !(key in trimmed));
    expect(dropped.length).toBeGreaterThan(0);
    expect(dropped).toEqual(present.slice(0, dropped.length));
    expect(summary).toEqual(fullHealthSummary);
  });

  it("never removes the evidence of the verdict", () => {
    const trimmed = degradeHealthSummary(fullHealthSummary, { maxChars: 1 });
    for (const key of [
      "t0",
      "secs",
      "bn",
      "lt_ms",
      "inp75_ms",
      "fps",
      "probe_ms",
      "gridRows",
      "ttfb_ms",
      "rtt_ms",
    ]) {
      expect(trimmed).toHaveProperty(key);
    }
  });

  it("records the buffer as the reason when asked", () => {
    expect(
      degradeHealthSummary(fullHealthSummary, {
        maxChars: 200,
        reason: "buffer",
      }).degraded,
    ).toBe("buffer");
  });

  it("keeps a base-mode line with the collector cost within the budget, dropping it before the verdict confidence", () => {
    const base = applyRecordingMode(fullHealthSummary, "base");
    expect(base).toHaveProperty("self_ms");
    const line = formatHealthLine(base, deviceHealthPtBR);
    expect(line.length).toBeLessThanOrEqual(300);
    const { self_ms: _selfCost, ...rest } = base;
    const withoutSelfCost = formatHealthLine(rest, deviceHealthPtBR, {
      maxChars: Infinity,
    });
    const tight = degradeHealthSummary(base, {
      maxChars: withoutSelfCost.length + 10,
      sentence: deviceHealthPtBR.health,
    });
    expect(tight).not.toHaveProperty("self_ms");
    expect(tight).toHaveProperty("rec");
    expect(tight).toHaveProperty("bnConf_pct");
  });
});

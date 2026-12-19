import { describe, expect, it } from "bun:test";
import { classifyDevice, computeBenchIndex } from "./device-class.ts";

describe("computeBenchIndex", () => {
  it("is 100 on the reference machine and falls as the runs get slower", () => {
    expect(computeBenchIndex([100, 100, 100])).toBe(100);
    expect(computeBenchIndex([400, 200, 210])).toBe(48);
    expect(computeBenchIndex([])).toBeUndefined();
    expect(computeBenchIndex([0, -5])).toBeUndefined();
  });
});

describe("classifyDevice", () => {
  it("classifies with every signal and full confidence", () => {
    expect(
      classifyDevice({
        cores: 12,
        memGb: 8,
        benchIndex: 200,
        gpuClass: "discrete",
      }),
    ).toEqual({
      devClass: "A",
      confidence: 1,
      used: ["cores", "memGb", "bench", "gpu"],
    });
    expect(
      classifyDevice({
        cores: 2,
        memGb: 2,
        benchIndex: 20,
        gpuClass: "software",
      }).devClass,
    ).toBe("D");
  });

  it("uses only the signals that are present and says how much it saw", () => {
    const result = classifyDevice({ cores: 4, memGb: 4 });
    expect(result).toMatchObject({ devClass: "B", used: ["cores", "memGb"] });
    expect(result.confidence).toBe(0.33);
    expect(classifyDevice({})).toEqual({
      devClass: null,
      confidence: 0,
      used: [],
    });
    expect(classifyDevice({ gpuClass: "unknown" }).devClass).toBeNull();
  });

  it("lets the measured benchmark outweigh the declared hardware", () => {
    expect(classifyDevice({ cores: 16, memGb: 8, benchIndex: 30 }).devClass).toBe("C");
  });

  it("accepts other limits", () => {
    expect(classifyDevice({ cores: 4 }, { cores: { a: 4, b: 2, c: 1 } }).devClass).toBe("A");
  });

  it('reads memory at the browser ceiling as "at least": same tier, half the confidence', () => {
    const exact = classifyDevice({ cores: 8, memGb: 8 });
    const capped = classifyDevice({ cores: 8, memGb: 8, memGbCapped: true });
    expect(capped.devClass).toBe(exact.devClass);
    expect(capped.confidence).toBeLessThan(exact.confidence);
    expect(capped.confidence).toBe(0.25);
    // Below the ceiling the flag changes nothing it could not prove.
    expect(classifyDevice({ memGb: 4, memGbCapped: true }).devClass).toBe("B");
  });
});

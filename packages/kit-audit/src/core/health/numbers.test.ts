import { describe, expect, it } from "bun:test";
import {
  distribution,
  linearSlope,
  median,
  medianAbsoluteDeviation,
  percentile,
} from "./numbers.ts";

describe("percentile", () => {
  it("uses the nearest rank and does not mutate the input", () => {
    const values = [40, 10, 30, 20];
    expect(percentile(values, 50)).toBe(20);
    expect(percentile(values, 75)).toBe(30);
    expect(percentile(values, 95)).toBe(40);
    expect(percentile(values, 0)).toBe(10);
    expect(values).toEqual([40, 10, 30, 20]);
  });

  it("ignores values that are not finite numbers and is undefined when nothing is left", () => {
    expect(percentile([Number.NaN, Infinity, "x", 5, 7], 100)).toBe(7);
    expect(percentile([], 50)).toBeUndefined();
    expect(distribution([Number.NaN])).toBeUndefined();
  });

  it("summarizes a series with count, p50, p75, p95 and max", () => {
    const series = Array.from({ length: 100 }, (_, index) => index + 1);
    expect(distribution(series)).toEqual({
      n: 100,
      p50: 50,
      p75: 75,
      p95: 95,
      max: 100,
    });
  });
});

describe("median, MAD and slope", () => {
  it("averages the middle pair of an even series", () => {
    expect(median([1, 2, 3, 4])).toBe(2.5);
    expect(median([3, 1, 2])).toBe(2);
    expect(medianAbsoluteDeviation([1, 2, 3, 4, 100])).toBe(1);
  });

  it("fits a line by least squares and refuses a series without spread", () => {
    expect(
      linearSlope([
        [0, 10],
        [1, 12],
        [2, 14],
      ]),
    ).toBeCloseTo(2);
    expect(
      linearSlope([
        [1, 1],
        [1, 5],
      ]),
    ).toBeUndefined();
    expect(linearSlope([[0, 1]])).toBeUndefined();
  });
});

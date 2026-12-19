import { describe, expect, it } from "bun:test";
import { isSessionSampled, seedToUnit } from "./sampling.ts";

describe("seedToUnit", () => {
  it("is FNV-1a over every character, scaled to [0, 1)", () => {
    // Reference values of the 32-bit FNV-1a hash.
    expect(seedToUnit("")).toBe(0x811c9dc5 / 2 ** 32);
    expect(seedToUnit("a")).toBe(0xe40c292c / 2 ** 32);
    expect(seedToUnit("foobar")).toBe(0xbf9cf968 / 2 ** 32);
  });
});

describe("isSessionSampled", () => {
  it("keeps everything for 1 or more, and for what is not a usable number", () => {
    expect(isSessionSampled("s", 1)).toBe(true);
    expect(isSessionSampled("s", 2)).toBe(true);
    expect(isSessionSampled("s", undefined)).toBe(true);
    expect(isSessionSampled("s", Number.NaN)).toBe(true);
    expect(isSessionSampled("s", "0" as unknown as number)).toBe(true);
    expect(isSessionSampled("s", null as unknown as number)).toBe(true);
  });

  it("drops everything for 0 or less", () => {
    expect(isSessionSampled("s", 0)).toBe(false);
    expect(isSessionSampled("s", -0.5)).toBe(false);
  });

  it("compares the seed with the rate strictly", () => {
    const unit = seedToUnit("seed-x");
    expect(isSessionSampled("seed-x", unit)).toBe(false);
    expect(isSessionSampled("seed-x", unit + 1e-9)).toBe(true);
    expect(isSessionSampled("seed-x", unit - 1e-9)).toBe(false);
  });
});

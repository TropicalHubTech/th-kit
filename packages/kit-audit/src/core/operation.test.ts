import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { vi } from "../test-kit/vi.ts";
import { isSessionSampled, seedToUnit } from "./sampling.ts";
import { setup } from "./test-kit.ts";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("sampling", () => {
  it("is deterministic for a seed and covers the extremes", () => {
    expect(seedToUnit("abc")).toBe(seedToUnit("abc"));
    expect(seedToUnit("abc")).toBeGreaterThanOrEqual(0);
    expect(seedToUnit("abc")).toBeLessThan(1);
    expect(isSessionSampled("abc", 1)).toBe(true);
    expect(isSessionSampled("abc", 0)).toBe(false);
    expect(isSessionSampled("abc", undefined)).toBe(true);
    expect(isSessionSampled("abc", Number.NaN)).toBe(true);
    expect(isSessionSampled("abc", 5)).toBe(true);
    expect(isSessionSampled("abc", -1)).toBe(false);
  });

  it("keeps about the requested share of many sessions", () => {
    let kept = 0;
    for (let index = 0; index < 4_000; index += 1) {
      if (isSessionSampled(`session-${index}`, 0.25)) kept += 1;
    }
    expect(kept / 4_000).toBeGreaterThan(0.2);
    expect(kept / 4_000).toBeLessThan(0.3);
  });

  it("a session left out records and sends nothing, a kept one behaves as usual", async () => {
    const left = setup({ sampleRate: 0 });
    left.recorder.record("info", "a");
    left.recorder.record("error", "b");
    await left.advance(60_000);
    expect(left.recorder.sampled).toBe(false);
    expect(left.send).not.toHaveBeenCalled();
    expect(left.recorder.buffered).toBe(0);

    const kept = setup({ sampleRate: 1 });
    kept.recorder.record("info", "a");
    await kept.advance(12_000);
    expect(kept.send).toHaveBeenCalledTimes(1);
  });

  it("uses the injected seed instead of the session id", () => {
    const rate = 0.5;
    const seed = Array.from({ length: 50 }, (_, index) => `seed-${index}`).find(
      (value) => !isSessionSampled(value, rate),
    )!;
    expect(setup({ sampleRate: rate, sampleSeed: seed }).recorder.sampled).toBe(false);
  });
});

describe("remote switch (enabled)", () => {
  it("pauses delivery without losing events and resumes when turned back on", async () => {
    let on = false;
    const { recorder, send, advance } = setup({ enabled: () => on });
    recorder.record("info", "first");
    await advance(12_000);
    expect(send).not.toHaveBeenCalled();
    expect(recorder.buffered).toBe(1);
    recorder.record("info", "second");
    on = true;
    await advance(12_000);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]![0].events.map((event: { text: string }) => event.text)).toEqual([
      "first",
      "second",
    ]);
  });

  it("does not hand anything to the beacon while paused, and never throws", async () => {
    const beacon = (() => true) as never;
    const { recorder, send } = setup({ enabled: () => false, beacon });
    recorder.record("info", "x");
    expect(() => recorder.finalize()).not.toThrow();
    expect(send).not.toHaveBeenCalled();
    expect(recorder.buffered).toBe(1);
  });

  it("a switch that throws counts as on", async () => {
    const { recorder, send, advance } = setup({
      enabled: () => {
        throw new Error("flag service down");
      },
    });
    recorder.record("info", "x");
    await advance(12_000);
    expect(send).toHaveBeenCalledTimes(1);
  });
});

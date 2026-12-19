import { afterEach, describe, expect, it } from "bun:test";
import { vi } from "../test-kit/vi.ts";
import { createSystemTimers, resolveTimers } from "./timers.ts";

afterEach(() => vi.useRealTimers());

describe("timers", () => {
  it("system timers use the real clock and can be cleared", () => {
    vi.useFakeTimers();
    vi.setSystemTime(42);
    const timers = createSystemTimers();
    const run = vi.fn();
    expect(timers.now()).toBe(42);
    const handle = timers.setTimer(run, 10);
    timers.clearTimer(handle);
    vi.advanceTimersByTime(20);
    expect(run).not.toHaveBeenCalled();
  });

  it("resolveTimers lets a partial override win and fills the rest", () => {
    const timers = resolveTimers({ now: () => 7 });
    expect(timers.now()).toBe(7);
    expect(typeof timers.setTimer).toBe("function");
  });
});

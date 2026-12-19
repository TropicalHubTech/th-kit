import { describe, expect, it } from "bun:test";
import { vi } from "../test-kit/vi.ts";
import { createEditCoalescer } from "./edit-coalescer.ts";
import { ptBR } from "./locale/pt-br.ts";

function setup(quietMs = 1000) {
  vi.useFakeTimers();
  const emit = vi.fn();
  const coalescer = createEditCoalescer({ emit, quietMs, locale: ptBR });
  return { emit, coalescer };
}

describe("createEditCoalescer", () => {
  // Typing "1", "10", "105" is one edit to the final value, not three lines.
  it("merges consecutive typing in a field into one edit, keeping the first before and the last after", () => {
    const { emit, coalescer } = setup();
    coalescer.note("k", "quantidade", "1", "10", 100);
    vi.advanceTimersByTime(500);
    coalescer.note("k", "quantidade", "10", "105", 200);
    expect(coalescer.pending).toBe(1);
    vi.advanceTimersByTime(999);
    expect(emit).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(emit).toHaveBeenCalledTimes(1);
    expect(emit).toHaveBeenCalledWith("quantidade 1 → 105", 200);
    expect(coalescer.pending).toBe(0);
    vi.useRealTimers();
  });

  it("emits nothing when the value went back to what it was", () => {
    const { emit, coalescer } = setup();
    coalescer.note("k", "desconto", "5", "6", 1);
    coalescer.note("k", "desconto", "6", "5", 2);
    vi.advanceTimersByTime(1000);
    expect(emit).not.toHaveBeenCalled();
    expect(coalescer.pending).toBe(0);
    vi.useRealTimers();
  });

  it("keeps different fields apart", () => {
    const { emit, coalescer } = setup();
    coalescer.note("a", "um", "1", "2", 1);
    coalescer.note("b", "dois", "3", "4", 2);
    vi.advanceTimersByTime(1000);
    expect(emit.mock.calls).toEqual([
      ["um 1 → 2", 1],
      ["dois 3 → 4", 2],
    ]);
    vi.useRealTimers();
  });

  it("flushAll releases everything pending at once and cancels the timers", () => {
    const { emit, coalescer } = setup();
    coalescer.note("a", "um", "1", "2", 1);
    coalescer.note("b", "dois", "3", "4", 2);
    coalescer.flushAll();
    expect(emit).toHaveBeenCalledTimes(2);
    expect(coalescer.pending).toBe(0);
    vi.advanceTimersByTime(5000);
    expect(emit).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
  });

  it("uses the default quiet window and real timers when none are injected", () => {
    vi.useFakeTimers();
    const emit = vi.fn();
    const coalescer = createEditCoalescer({ emit, locale: ptBR });
    coalescer.note("k", "x", "a", "b", 9);
    vi.advanceTimersByTime(1199);
    expect(emit).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(emit).toHaveBeenCalledWith("x a → b", 9);
    vi.useRealTimers();
  });

  it("uses injected timer functions", () => {
    const setTimer = vi.fn(() => "h");
    const clearTimer = vi.fn();
    const emit = vi.fn();
    const coalescer = createEditCoalescer({
      emit,
      setTimer,
      clearTimer,
      locale: ptBR,
    });
    coalescer.note("k", "x", "a", "b", 1);
    coalescer.note("k", "x", "b", "c", 2);
    expect(clearTimer).toHaveBeenCalledWith("h");
    expect(setTimer).toHaveBeenCalledTimes(2);
  });
});

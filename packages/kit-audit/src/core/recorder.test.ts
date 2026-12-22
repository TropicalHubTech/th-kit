import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { vi } from "../test-kit/vi.ts";
import { AUDIT_BUSY_THRESHOLD, AUDIT_LIMITS, AUDIT_TIMING, type AuditBatch } from "./event.ts";
import { createAuditRecorder } from "./recorder.ts";
import type { AuditSendResult } from "./transport.ts";
import { setup } from "./test-kit.ts";

beforeEach(() => {
  vi.useFakeTimers();
});

// The next file runs in the same process, and needs a clock that moves.
afterEach(() => {
  vi.useRealTimers();
});

describe("record", () => {
  it("ignores empty text and cleans what it keeps", async () => {
    const t = setup();
    t.recorder.record("info", "   ");
    expect(t.recorder.buffered).toBe(0);
    t.recorder.record("info", " a\nb ", 7);
    await t.recorder.flush();
    expect(t.sent[0]!.events).toEqual([{ n: 1, at: 7, kind: "info", text: "a b" }]);
    expect(t.sent[0]).toMatchObject({
      sessionId: "s1",
      openedAt: 5,
      userId: "u1",
      version: "1.0.0",
      screen: "100x100",
    });
    expect(t.sent[0]).not.toHaveProperty("userName");
  });

  it("includes the user name when provided and non-empty", async () => {
    const t = setup({ userName: () => "Bia" });
    t.recorder.record("info", "x");
    await t.recorder.flush();
    expect(t.sent[0]!.userName).toBe("Bia");
    const u = setup({ userName: () => "" });
    u.recorder.record("info", "x");
    await u.recorder.flush();
    expect(u.sent[0]).not.toHaveProperty("userName");
  });

  it("still sends the events when the host callbacks throw", async () => {
    const boom = () => {
      throw new Error("boom");
    };
    const t = setup({ userId: boom, userName: boom, screen: boom });
    t.recorder.record("info", "x");
    await expect(t.recorder.flush()).resolves.toBeUndefined();
    expect(t.sent[0]).toMatchObject({ userId: "", screen: "" });
    expect(t.sent[0]!.events).toHaveLength(1);
  });

  it('folds a repeated click or nav within the window into "(×N)" and refreshes its time', async () => {
    const t = setup();
    t.recorder.record("click", 'clicou em "A"', 100);
    t.recorder.record("click", 'clicou em "A"', 600);
    t.recorder.record("click", 'clicou em "A"', 1100);
    expect(t.recorder.buffered).toBe(1);
    await t.recorder.flush();
    expect(t.sent[0]!.events).toEqual([
      { n: 1, at: 1100, kind: "click", text: 'clicou em "A" (×3)' },
    ]);
  });

  it("does not fold outside the window, other text, other kinds or non-repeatable kinds", () => {
    const t = setup();
    t.recorder.record("click", "A", 0);
    t.recorder.record("click", "A", AUDIT_TIMING.repeatWindowMs + 1);
    t.recorder.record("click", "B", AUDIT_TIMING.repeatWindowMs + 2);
    t.recorder.record("nav", "B", AUDIT_TIMING.repeatWindowMs + 3);
    t.recorder.record("info", "C", 5000);
    t.recorder.record("info", "C", 5001);
    t.recorder.record("open", "D", 5002);
    t.recorder.record("open", "D", 5003);
    // 'info' now folds too (5001 joins 5000); 'open' never folds.
    expect(t.recorder.buffered).toBe(7);
  });

  it("folds an earlier-timed repeat without moving the event back in time", async () => {
    const t = setup();
    t.recorder.record("nav", "A", 1000);
    t.recorder.record("nav", "A", 900);
    await t.recorder.flush();
    expect(t.sent[0]!.events[0]).toMatchObject({ at: 1000, text: "A (×2)" });
  });

  it("inserts late events in time order", async () => {
    const t = setup();
    t.recorder.record("info", "late", 300);
    t.recorder.record("info", "early", 100);
    t.recorder.record("info", "mid", 200);
    await t.recorder.flush();
    expect(t.sent[0]!.events.map((e) => e.text)).toEqual(["early", "mid", "late"]);
  });

  // The API drops numbers it has already seen, so an event recorded late with
  // an earlier time must still get a higher number than what was sent before.
  it("gives order numbers at send time: a late event with an earlier time still gets a higher n", async () => {
    const t = setup();
    t.recorder.record("info", "A", 500);
    await t.recorder.flush();
    t.recorder.record("info", "B", 100);
    await t.recorder.flush();
    expect(t.sent[0]!.events[0]!.n).toBe(1);
    expect(t.sent[1]!.events[0]!.n).toBeGreaterThan(t.sent[0]!.events[0]!.n);
  });

  it("drops non-errors first when the buffer overflows, then the oldest error", async () => {
    const t = setup();
    t.recorder.record("error", "E0", 1);
    for (let i = 0; i < AUDIT_LIMITS.bufferEvents; i += 1)
      t.recorder.record("info", `i${i}`, 10 + i);
    expect(t.recorder.buffered).toBe(AUDIT_LIMITS.bufferEvents);
    await t.recorder.flush();
    const texts = t.sent[0]!.events.map((e) => e.text);
    expect(texts).toContain("E0");
    expect(texts).not.toContain("i0");
    const e = setup();
    for (let i = 0; i < AUDIT_LIMITS.bufferEvents + 1; i += 1)
      e.recorder.record("error", `e${i}`, i);
    expect(e.recorder.buffered).toBe(AUDIT_LIMITS.bufferEvents);
    await e.recorder.flush();
    expect(e.sent[0]!.events.map((x) => x.text)).not.toContain("e0");
  });
});

describe("scheduling", () => {
  it("sends on the normal interval, not before", async () => {
    const t = setup();
    t.recorder.record("info", "x");
    await t.advance(AUDIT_TIMING.flushIntervalMs - 1);
    expect(t.send).not.toHaveBeenCalled();
    await t.advance(1);
    expect(t.send).toHaveBeenCalledTimes(1);
  });

  it("sends an error after 1.5s and does not postpone to the slow interval afterwards", async () => {
    const t = setup();
    t.recorder.record("info", "x");
    t.recorder.record("error", "boom");
    t.recorder.record("info", "y");
    await t.advance(AUDIT_TIMING.errorFlushDelayMs);
    expect(t.send).toHaveBeenCalledTimes(1);
    expect(t.sent[0]!.events.map((e) => e.text)).toEqual(["x", "boom", "y"]);
  });

  it("brings the send forward to 1s when many events are buffered", async () => {
    const t = setup();
    for (let i = 0; i < AUDIT_BUSY_THRESHOLD; i += 1) t.recorder.record("info", `e${i}`);
    await t.advance(AUDIT_TIMING.busyFlushDelayMs);
    expect(t.send).toHaveBeenCalledTimes(1);
  });

  it("splits batches by event count and keeps sending the rest", async () => {
    const t = setup();
    for (let i = 0; i < AUDIT_LIMITS.batchEvents + 5; i += 1) t.recorder.record("info", `e${i}`, i);
    await t.advance(AUDIT_TIMING.busyFlushDelayMs);
    expect(t.sent[0]!.events).toHaveLength(AUDIT_LIMITS.batchEvents);
    await t.advance(AUDIT_TIMING.flushIntervalMs);
    expect(t.sent[1]!.events).toHaveLength(5);
    expect(t.recorder.buffered).toBe(0);
  });

  it("splits batches by characters", async () => {
    const t = setup();
    for (let i = 0; i < 80; i += 1) t.recorder.record("info", `${i}`.padEnd(300, "x"), i);
    await t.recorder.flush();
    expect(t.sent[0]!.events.length).toBeLessThan(80);
    expect(t.sent[0]!.events.length).toBeGreaterThan(1);
  });

  it("runs before-flush hooks, survives a throwing hook, and does not send when empty", async () => {
    const t = setup();
    const hook = vi.fn();
    t.recorder.onBeforeFlush(() => {
      throw new Error("bad hook");
    });
    t.recorder.onBeforeFlush(hook);
    await t.recorder.flush();
    expect(hook).toHaveBeenCalledTimes(1);
    expect(t.send).not.toHaveBeenCalled();
  });

  it("a hook that records events gets them into the same batch", async () => {
    const t = setup();
    t.recorder.onBeforeFlush(() => t.recorder.record("edit", "typed", 1));
    await t.recorder.flush();
    expect(t.sent[0]!.events.map((e) => e.text)).toEqual(["typed"]);
  });

  it("flush during an in-flight send asks for another round shortly after", async () => {
    const t = setup();
    let release!: (r: AuditSendResult) => void;
    t.send.mockImplementationOnce(
      () => new Promise<AuditSendResult>((resolve) => (release = resolve)),
    );
    t.recorder.record("info", "a");
    const first = t.recorder.flush();
    t.recorder.record("info", "b");
    await t.recorder.flush();
    expect(t.send).toHaveBeenCalledTimes(1);
    release({ ok: true });
    await first;
    await t.advance(AUDIT_TIMING.busyFlushDelayMs);
    expect(t.send.mock.calls.map(([b]) => b.events.map((e) => e.text))).toEqual([["a"], ["b"]]);
  });

  it("schedules the slow interval for events that arrived during a send without a second flush", async () => {
    const t = setup();
    let release!: (r: AuditSendResult) => void;
    t.send.mockImplementationOnce(
      () => new Promise<AuditSendResult>((resolve) => (release = resolve)),
    );
    t.recorder.record("info", "a");
    const first = t.recorder.flush();
    t.recorder.record("info", "b");
    release({ ok: true });
    await first;
    await t.advance(AUDIT_TIMING.flushIntervalMs);
    expect(t.send).toHaveBeenCalledTimes(2);
  });
});

describe("defaults", () => {
  it("uses real Date.now and timeouts when none are injected", async () => {
    vi.setSystemTime(2_000_000);
    const send = vi.fn(async (_batch: AuditBatch) => ({ ok: true }) as AuditSendResult);
    const recorder = createAuditRecorder({
      sessionId: "s",
      openedAt: 1,
      userId: () => "u",
      version: "v",
      screen: () => "x",
      transport: { send },
    });
    recorder.record("info", "a");
    expect(recorder.buffered).toBe(1);
    await vi.advanceTimersByTimeAsync(AUDIT_TIMING.flushIntervalMs);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]![0]).toMatchObject({
      events: [{ at: 2_000_000 }],
    });
    recorder.record("info", "b");
    recorder.stop();
  });
});

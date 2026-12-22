import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { vi } from "../test-kit/vi.ts";
import { AUDIT_LIMITS, AUDIT_TIMING, type AuditBatch } from "./event.ts";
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

describe("failures", () => {
  it("retries the exact same batch with exponential backoff; new events wait for the next one", async () => {
    const t = setup();
    t.results.push({ ok: false, retry: true }, { ok: false, retry: true }, { ok: true });
    t.recorder.record("info", "a");
    await t.recorder.flush();
    t.recorder.record("info", "late");
    await t.advance(AUDIT_TIMING.retryBaseMs - 1);
    expect(t.send).toHaveBeenCalledTimes(1);
    await t.advance(1);
    expect(t.send).toHaveBeenCalledTimes(2);
    await t.advance(AUDIT_TIMING.retryBaseMs * 2);
    expect(t.send).toHaveBeenCalledTimes(3);
    expect(t.sent[1]!.events).toEqual(t.sent[0]!.events);
    expect(t.sent[2]!.events).toEqual(t.sent[0]!.events);
    expect(t.sent[0]!.events.map((e) => e.text)).toEqual(["a"]);
    await t.advance(AUDIT_TIMING.flushIntervalMs);
    expect(t.sent[3]!.events.map((e) => e.text)).toEqual(["late"]);
    expect(t.sent[3]!.events[0]!.n).toBe(2);
  });

  it("treats a thrown send as a retryable failure and caps the backoff at 60s", async () => {
    const t = setup();
    t.results.push(new Error("network"));
    t.recorder.record("info", "a");
    await t.recorder.flush();
    for (const wait of [5_000, 10_000, 20_000, 40_000]) {
      await t.advance(wait - 1);
      const before = t.send.mock.calls.length;
      await t.advance(1);
      expect(t.send.mock.calls.length).toBe(before + 1);
    }
    expect(t.timers.size).toBe(1);
    const at = [...t.timers.values()][0]!.at;
    expect(at - t.now()).toBe(AUDIT_TIMING.retryMaxMs);
  });

  it("abandons the pending batch after 6 consecutive retries and moves on with new events", async () => {
    const t = setup();
    t.results.push({ ok: false, retry: true });
    t.recorder.record("info", "a");
    await t.recorder.flush();
    for (let i = 0; i < 4; i += 1) await t.advance(AUDIT_TIMING.retryMaxMs);
    expect(t.send).toHaveBeenCalledTimes(5);
    t.recorder.record("info", "b");
    await t.advance(AUDIT_TIMING.retryMaxMs);
    expect(t.send).toHaveBeenCalledTimes(6);
    expect(t.recorder.buffered).toBe(1);
    t.results.length = 0;
    t.results.push({ ok: true });
    await t.advance(AUDIT_TIMING.retryMaxMs);
    expect(t.sent[6]!.events.map((e) => e.text)).toEqual(["b"]);
    expect(t.recorder.buffered).toBe(0);
  });

  it("drops the batch without rescheduling when the cap is hit and nothing else is buffered", async () => {
    const t = setup();
    t.results.push({ ok: false, retry: true });
    t.recorder.record("info", "a");
    await t.recorder.flush();
    for (let i = 0; i < 5; i += 1) await t.advance(AUDIT_TIMING.retryMaxMs);
    expect(t.send).toHaveBeenCalledTimes(6);
    expect(t.recorder.buffered).toBe(0);
    expect(t.timers.size).toBe(0);
  });

  it("discards a refused batch and stops after three consecutive refusals", async () => {
    const t = setup();
    t.results.push({ ok: false, retry: false });
    for (let i = 0; i < 3; i += 1) {
      t.recorder.record("info", `e${i}`);
      await t.recorder.flush();
      if (i < 2) {
        expect(t.recorder.stopped).toBe(false);
        expect(t.recorder.buffered).toBe(0);
      }
    }
    expect(t.recorder.stopped).toBe(true);
  });

  it("a success resets the refusal count", async () => {
    const t = setup();
    for (const r of [
      { ok: false, retry: false },
      { ok: false, retry: false },
      { ok: true },
      { ok: false, retry: false },
      { ok: false, retry: false },
    ] as AuditSendResult[]) {
      t.results.length = 0;
      t.results.push(r);
      t.recorder.record("info", "x");
      await t.recorder.flush();
    }
    expect(t.recorder.stopped).toBe(false);
  });

  it("stops at once on a fatal refusal and ignores everything after", async () => {
    const t = setup();
    t.results.push({ ok: false, retry: false, fatal: true });
    t.recorder.record("info", "a");
    await t.recorder.flush();
    expect(t.recorder.stopped).toBe(true);
    t.recorder.record("info", "b");
    await t.recorder.flush();
    t.recorder.finalize();
    expect(t.recorder.buffered).toBe(0);
    expect(t.send).toHaveBeenCalledTimes(1);
  });

  it("discards the result of a send that finishes after stop", async () => {
    const t = setup();
    let release!: (r: AuditSendResult) => void;
    t.send.mockImplementationOnce(
      () => new Promise<AuditSendResult>((resolve) => (release = resolve)),
    );
    t.recorder.record("info", "a");
    const flushing = t.recorder.flush();
    t.recorder.stop();
    release({ ok: false, retry: true });
    await flushing;
    expect(t.timers.size).toBe(0);
  });
});

describe("stop", () => {
  it("clears timers and buffer", () => {
    const t = setup();
    t.recorder.record("info", "a");
    expect(t.timers.size).toBe(1);
    t.recorder.stop();
    expect(t.recorder.stopped).toBe(true);
    expect(t.recorder.buffered).toBe(0);
    expect(t.timers.size).toBe(0);
    t.recorder.record("info", "b");
    expect(t.recorder.buffered).toBe(0);
  });

  it("stop without a pending timer is harmless", () => {
    const t = setup();
    t.recorder.stop();
    expect(t.recorder.stopped).toBe(true);
  });
});

describe("finalize", () => {
  it("delivers buffered events through the beacon, without sending", () => {
    const beacon = vi.fn(() => true);
    const t = setup({ beacon });
    t.recorder.record("info", "a");
    t.recorder.finalize();
    expect(beacon).toHaveBeenCalledTimes(1);
    expect((beacon.mock.calls[0] as unknown as [AuditBatch])[0].events.map((e) => e.text)).toEqual([
      "a",
    ]);
    expect(t.send).not.toHaveBeenCalled();
    // Not final: the batch stays pending, to be resent if the beacon was lost.
    expect(t.recorder.buffered).toBe(1);
  });

  it("a final finalize (force) leaves nothing pending", () => {
    const t = setup({ beacon: vi.fn(() => true) });
    t.recorder.record("info", "a");
    t.recorder.finalize({ force: true });
    expect(t.recorder.buffered).toBe(0);
  });

  it("a final finalize sends everything that is buffered, not only the first batch", async () => {
    const t = setup();
    for (let i = 1; i <= 300; i += 1) t.recorder.record("edit", `e${i}`);
    t.recorder.finalize({ force: true });
    t.recorder.stop();
    await vi.advanceTimersByTimeAsync(0);
    const events = t.sent.flatMap((batch) => batch.events);
    expect(events.map((e) => e.n)).toEqual(Array.from({ length: 300 }, (_, index) => index + 1));
    expect(Math.max(...t.sent.map((batch) => batch.events.length))).toBeLessThanOrEqual(
      AUDIT_LIMITS.batchEvents,
    );
  });

  it("without a beacon the batches of a final finalize go one after the other, in order", async () => {
    let answer: Array<() => void> = [];
    const firsts: number[] = [];
    const recorder = createAuditRecorder({
      sessionId: "s1",
      openedAt: 1,
      userId: () => "u1",
      version: "1",
      transport: {
        send: (batch) => {
          firsts.push(batch.events[0]!.n);
          return new Promise((resolve) => answer.push(() => resolve({ ok: true })));
        },
      },
    });
    for (let i = 1; i <= 300; i += 1) recorder.record("edit", `e${i}`);
    recorder.finalize({ force: true });
    recorder.stop();
    expect(firsts).toEqual([1]);
    for (const expected of [
      [1, 121],
      [1, 121, 241],
    ]) {
      const waiting = answer;
      answer = [];
      for (const resolve of waiting) resolve();
      await vi.advanceTimersByTimeAsync(0);
      expect(firsts).toEqual(expected);
    }
  });

  it("what the browser refused on the way out goes again as a normal send, in order", async () => {
    const calls: Array<{ first: number; keepalive: boolean }> = [];
    let taken = 0;
    const recorder = createAuditRecorder({
      sessionId: "s1",
      openedAt: 1,
      userId: () => "u1",
      version: "1",
      transport: {
        // One batch fits what the browser takes on the way out; the others are refused by both ways.
        beacon: () => (taken += 1) === 1,
        send: async (batch, options) => {
          const keepalive = options?.keepalive === true;
          calls.push({ first: batch.events[0]!.n, keepalive });
          return keepalive ? { ok: false, retry: true } : { ok: true };
        },
      },
    });
    for (let i = 1; i <= 300; i += 1) recorder.record("edit", `e${i}`);
    recorder.finalize({ force: true });
    recorder.stop();
    await vi.advanceTimersByTimeAsync(0);
    expect(calls.filter(({ keepalive }) => !keepalive).map(({ first }) => first)).toEqual([
      121, 241,
    ]);
  });

  it("after a background finalize the next flush resends the same events", async () => {
    const t = setup({ beacon: vi.fn(() => true) });
    t.recorder.record("info", "a");
    t.recorder.finalize();
    await t.recorder.flush();
    expect(t.sent[0]!.events.map((e) => [e.n, e.text])).toEqual([[1, "a"]]);
    expect(t.recorder.buffered).toBe(0);
  });

  it("a send that finishes after a background finalize keeps the events the finalize added", async () => {
    const t = setup({ beacon: vi.fn(() => false) });
    let resolveFirst!: (result: AuditSendResult) => void;
    t.send.mockImplementationOnce(
      (batch) =>
        new Promise<AuditSendResult>((resolve) => {
          t.sent.push(structuredClone(batch));
          resolveFirst = resolve;
        }),
    );
    t.recorder.record("info", "a");
    const flushing = t.recorder.flush();
    t.recorder.record("info", "b");
    t.recorder.finalize();
    expect(t.recorder.buffered).toBe(2);
    resolveFirst({ ok: true });
    await flushing;
    // `a` is confirmed; `b` (n greater than the sent ones) is still pending.
    expect(t.recorder.buffered).toBe(1);
    await t.recorder.flush();
    const last = t.sent[t.sent.length - 1]!;
    expect(last.events.map((e) => [e.n, e.text])).toEqual([[2, "b"]]);
    expect(t.recorder.buffered).toBe(0);
  });

  async function finalizeDuringSend(result: AuditSendResult, failures = 0) {
    const t = setup({ beacon: vi.fn(() => false) });
    let resolveFirst!: (result: AuditSendResult) => void;
    for (let index = 0; index < failures; index += 1) {
      t.results.push({ ok: false, retry: true });
    }
    t.recorder.record("info", "a");
    // Earlier failures put `a` in the retry loop; the last send is the one we hold.
    for (let index = 0; index < failures; index += 1) {
      await t.recorder.flush();
      await t.advance(AUDIT_TIMING.retryMaxMs);
    }
    t.send.mockImplementationOnce(
      (batch) =>
        new Promise<AuditSendResult>((resolve) => {
          t.sent.push(structuredClone(batch));
          resolveFirst = resolve;
        }),
    );
    const flushing = t.recorder.flush();
    t.recorder.record("info", "b");
    t.recorder.finalize();
    resolveFirst(result);
    await flushing;
    return t;
  }

  it("a refusal that lands after a background finalize keeps the events the finalize added", async () => {
    const t = await finalizeDuringSend({ ok: false, retry: false });
    expect(t.recorder.buffered).toBe(1);
    await t.recorder.flush();
    expect(t.sent[t.sent.length - 1]!.events.map((e) => e.text)).toEqual(["b"]);
  });

  it("the retry-limit abandon keeps the events the finalize added", async () => {
    const t = await finalizeDuringSend({ ok: false, retry: true }, 5);
    expect(t.recorder.buffered).toBe(1);
    expect(t.timers.size).toBeGreaterThan(0);
  });

  it("falls back to a keepalive send when the beacon refuses, throws or is absent", async () => {
    for (const beacon of [
      () => false,
      () => {
        throw new Error("x");
      },
      undefined,
    ]) {
      const t = setup({ beacon });
      t.recorder.record("info", "a");
      t.recorder.finalize();
      expect(t.send).toHaveBeenCalledWith(
        expect.objectContaining({
          events: [expect.objectContaining({ text: "a" })],
        }),
        { keepalive: true },
      );
    }
  });

  it("swallows a rejected keepalive send", async () => {
    const t = setup();
    t.send.mockRejectedValueOnce(new Error("x"));
    t.recorder.record("info", "a");
    expect(() => t.recorder.finalize()).not.toThrow();
    await vi.advanceTimersByTimeAsync(0);
  });

  it("resends the in-flight batch together with new events (the API dedups by n)", async () => {
    const beacon = vi.fn(() => true);
    const t = setup({ beacon });
    t.results.push({ ok: false, retry: true });
    t.recorder.record("info", "a");
    await t.recorder.flush();
    t.recorder.record("info", "b");
    t.recorder.finalize();
    const batch = (beacon.mock.calls[0] as unknown as [AuditBatch])[0];
    expect(batch.events.map((e) => [e.n, e.text])).toEqual([
      [1, "a"],
      [2, "b"],
    ]);
    expect(t.recorder.buffered).toBe(2);
  });

  it("runs the hooks, does nothing when empty, and is throttled to once per 2s", async () => {
    const beacon = vi.fn(() => true);
    const t = setup({ beacon });
    const hook = vi.fn();
    t.recorder.onBeforeFlush(hook);
    t.recorder.finalize();
    expect(hook).toHaveBeenCalledTimes(1);
    expect(beacon).not.toHaveBeenCalled();
    t.recorder.record("info", "a");
    t.recorder.finalize();
    t.recorder.record("info", "b");
    t.recorder.finalize();
    expect(beacon).toHaveBeenCalledTimes(1);
    expect(hook).toHaveBeenCalledTimes(2);
    await t.advance(2_000);
    t.recorder.finalize();
    expect(beacon).toHaveBeenCalledTimes(2);
  });

  it("does not send an empty batch when every pending event was a no-op", () => {
    const beacon = vi.fn(() => true);
    const t = setup({ beacon });
    t.recorder.finalize();
    expect(beacon).not.toHaveBeenCalled();
  });
});

describe("finalize on leaving the screen", () => {
  it("force skips the 2s throttle so late events are not lost", () => {
    const beacon = vi.fn(() => true);
    const t = setup({ beacon });
    t.recorder.record("info", "a");
    t.recorder.finalize();
    t.recorder.record("info", "b");
    t.recorder.finalize({ force: true });
    expect(beacon).toHaveBeenCalledTimes(2);
  });

  it("keeps the resent in-flight batch plus new events under the beacon size limit", async () => {
    const beacon = vi.fn(() => true);
    const t = setup({ beacon });
    t.results.push({ ok: false, retry: true });
    const text = "x".repeat(300);
    for (let index = 0; index < 60; index += 1) t.recorder.record("edit", `${index} ${text}`);
    await t.recorder.flush();
    for (let index = 0; index < 60; index += 1) t.recorder.record("edit", `n${index} ${text}`);
    t.recorder.finalize();
    const sent = (beacon.mock.calls[0] as unknown as [AuditBatch])[0];
    const characters = sent.events.reduce((sum, e) => sum + e.text.length + 48, 0);
    expect(characters).toBeLessThanOrEqual(20_000);
    expect(sent.events[0]!.n).toBe(1);
    expect(t.recorder.buffered).toBeGreaterThan(0);
  });
});

describe("buffer overflow", () => {
  it("tells how many events were thrown away instead of dropping them silently", async () => {
    const t = setup();
    for (let index = 0; index < 450; index += 1) t.recorder.record("edit", `e${index}`);
    await t.recorder.flush();
    const texts = t.sent[0]!.events.map((e) => e.text);
    expect(texts[0]).toBe("a tela descartou 50 eventos por excesso de atividade");
  });
});

describe("retry floor and error spacing", () => {
  it("activity does not shorten a retry wait", async () => {
    const t = setup();
    t.results.push({ ok: false, retry: true });
    t.recorder.record("info", "a");
    await t.recorder.flush();
    const due = [...t.timers.values()].map((timer) => timer.at - t.now());
    expect(due[0]).toBe(AUDIT_TIMING.retryBaseMs);
    t.recorder.record("error", "boom");
    const after = [...t.timers.values()].map((timer) => timer.at - t.now());
    expect(Math.min(...after)).toBeGreaterThanOrEqual(AUDIT_TIMING.retryBaseMs);
  });

  it("a storm of errors writes at most once per minimum gap", async () => {
    const t = setup();
    t.recorder.record("error", "one");
    await t.advance(AUDIT_TIMING.errorFlushDelayMs);
    expect(t.sent).toHaveLength(1);
    t.recorder.record("error", "two");
    const wait = Math.min(...[...t.timers.values()].map((timer) => timer.at - t.now()));
    expect(wait).toBeGreaterThanOrEqual(
      AUDIT_TIMING.errorFlushMinGapMs - AUDIT_TIMING.errorFlushDelayMs,
    );
  });
});

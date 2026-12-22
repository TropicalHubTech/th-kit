import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { vi } from "../test-kit/vi.ts";
import { AUDIT_TIMING, type AuditKind } from "./event.ts";
import { setup } from "./test-kit.ts";

beforeEach(() => {
  vi.useFakeTimers();
});

// The next file runs in the same process, and needs a clock that moves.
afterEach(() => {
  vi.useRealTimers();
});

describe("repeated events", () => {
  it.each(["click", "nav", "error", "warn", "info"] as const)(
    'folds a repeated %s into "(×N)"',
    async (kind) => {
      const t = setup();
      t.recorder.record(kind, "same", 100);
      t.recorder.record(kind, "same", 200);
      await t.recorder.flush();
      expect(t.sent[0]!.events).toHaveLength(1);
      expect(t.sent[0]!.events[0]!.text).toBe("same (×2)");
    },
  );

  it.each(["open", "edit", "api", "remote"] as const)("never folds a repeated %s", async (kind) => {
    const t = setup();
    t.recorder.record(kind, "same", 100);
    t.recorder.record(kind, "same", 200);
    await t.recorder.flush();
    expect(t.sent[0]!.events).toHaveLength(2);
  });

  it("folds up to the edge of the window and not beyond it", async () => {
    const t = setup();
    const edge = AUDIT_TIMING.repeatWindowMs;
    t.recorder.record("click", "a", 1000);
    t.recorder.record("click", "a", 1000 + edge);
    t.recorder.record("click", "a", 1000 + edge + edge + 1);
    await t.recorder.flush();
    expect(t.sent[0]!.events.map((event) => event.text)).toEqual(["a (×2)", "a"]);
  });

  it("a different kind or text starts a new event", async () => {
    const t = setup();
    const kinds: AuditKind[] = ["click", "nav", "click"];
    kinds.forEach((kind, index) => t.recorder.record(kind, "a", 100 + index));
    t.recorder.record("click", "b", 110);
    await t.recorder.flush();
    expect(t.sent[0]!.events).toHaveLength(4);
  });
});

describe("remote switch", () => {
  it("keeps what is buffered while paused and delivers it once it is back on", async () => {
    let on = false;
    const t = setup({ enabled: () => on });
    t.recorder.record("click", "a");
    await t.recorder.flush();
    expect(t.sent).toHaveLength(0);
    expect(t.recorder.buffered).toBe(1);
    on = true;
    // No new activity: the recorder must come back by itself.
    await t.advance(AUDIT_TIMING.flushIntervalMs);
    expect(t.sent).toHaveLength(1);
  });

  it("does not arm a timer for nothing while paused and empty", async () => {
    const t = setup({ enabled: () => false });
    await t.recorder.flush();
    expect(t.timers.size).toBe(0);
  });

  it("does not finalize while paused", () => {
    const beacon = vi.fn(() => true);
    const t = setup({ enabled: () => false, beacon });
    t.recorder.record("click", "a");
    t.recorder.finalize();
    expect(beacon).not.toHaveBeenCalled();
    expect(t.send).not.toHaveBeenCalled();
  });

  it("a switch that throws counts as on", async () => {
    const t = setup({
      enabled: () => {
        throw new Error("boom");
      },
    });
    t.recorder.record("click", "a");
    await t.recorder.flush();
    expect(t.sent).toHaveLength(1);
  });
});

describe("timers after a flush", () => {
  it("leaves no timer behind when everything was delivered", async () => {
    const t = setup();
    t.recorder.record("click", "a");
    await t.advance(AUDIT_TIMING.flushIntervalMs);
    expect(t.sent).toHaveLength(1);
    expect(t.timers.size).toBe(0);
  });

  it("keeps the retry wait as a floor when new events arrive meanwhile", async () => {
    const t = setup();
    t.results.push({ ok: false, retry: true });
    t.recorder.record("click", "a");
    await t.recorder.flush();
    expect(t.sent).toHaveLength(1);
    t.results.length = 0;
    t.results.push({ ok: true });
    // An error asks to go soon (1.5 s), but the retry wait (5 s) comes first.
    t.recorder.record("error", "boom");
    await t.advance(AUDIT_TIMING.errorFlushDelayMs + 100);
    expect(t.sent).toHaveLength(1);
    await t.advance(AUDIT_TIMING.retryBaseMs);
    expect(t.sent).toHaveLength(2);
  });
});

describe("finalize delivery", () => {
  it("falls back to send with keepalive when there is no beacon", () => {
    const t = setup();
    t.recorder.record("click", "a");
    t.recorder.finalize();
    expect(t.send).toHaveBeenCalledTimes(1);
    expect((t.send.mock.calls[0] as unknown[])[1]).toEqual({ keepalive: true });
  });

  it("falls back to send when the beacon refuses, or throws", () => {
    const refusing = setup({ beacon: () => false });
    refusing.recorder.record("click", "a");
    refusing.recorder.finalize();
    expect(refusing.send).toHaveBeenCalledTimes(1);
    const throwing = setup({
      beacon: () => {
        throw new Error("no beacon");
      },
    });
    throwing.recorder.record("click", "a");
    throwing.recorder.finalize();
    expect(throwing.send).toHaveBeenCalledTimes(1);
  });

  it("sends nothing when there is nothing to send", () => {
    const beacon = vi.fn(() => true);
    const t = setup({ beacon });
    t.recorder.finalize({ force: true });
    expect(beacon).not.toHaveBeenCalled();
    expect(t.send).not.toHaveBeenCalled();
  });

  it("tops the batch up to the limit counting what is resent", async () => {
    const beacon = vi.fn((_batch: unknown) => true);
    const t = setup({ beacon });
    for (let index = 0; index < 5; index += 1) {
      t.recorder.record("open", `event ${index}`);
    }
    t.recorder.finalize();
    const first = beacon.mock.calls[0]![0] as { events: unknown[] };
    expect(first.events).toHaveLength(5);
    t.recorder.record("open", "later");
    t.recorder.finalize({ force: true });
    const second = beacon.mock.calls[1]![0] as { events: unknown[] };
    expect(second.events).toHaveLength(6);
  });
});

import { describe, expect, it } from "bun:test";
import { vi } from "../test-kit/vi.ts";
import { createAuditRecorder } from "./recorder.ts";
import { createCollectingTransport, createFakeClock } from "./testing.ts";

describe("createFakeClock", () => {
  it("fires due timers in time order and moves now", async () => {
    const clock = createFakeClock(100);
    const order: string[] = [];
    clock.setTimer(() => order.push("b"), 50);
    clock.setTimer(() => order.push("a"), 10);
    const cancelled = clock.setTimer(() => order.push("x"), 20);
    clock.clearTimer(cancelled);
    expect(clock.pendingTimers).toBe(3 - 1);
    await clock.advance(60);
    expect(order).toEqual(["a", "b"]);
    expect(clock.now()).toBe(160);
    expect(clock.pendingTimers).toBe(0);
  });

  it("a timer scheduled by a timer fires inside the same advance", async () => {
    const clock = createFakeClock();
    const fired = vi.fn();
    clock.setTimer(() => clock.setTimer(fired, 5), 5);
    await clock.advance(10);
    expect(fired).toHaveBeenCalledTimes(1);
  });
});

describe("createCollectingTransport", () => {
  it("collects batches and answers with the scripted results, repeating the last", async () => {
    const transport = createCollectingTransport();
    transport.respondWith({ ok: false, retry: true }, { ok: true });
    const batch = {} as never;
    expect(await transport.send(batch)).toEqual({ ok: false, retry: true });
    expect(await transport.send(batch)).toEqual({ ok: true });
    expect(await transport.send(batch)).toEqual({ ok: true });
    expect(transport.batches).toHaveLength(3);
  });

  it("works end to end with the recorder", async () => {
    const clock = createFakeClock();
    const transport = createCollectingTransport();
    const recorder = createAuditRecorder({
      ...clock,
      sessionId: "s-1234",
      openedAt: clock.now(),
      userId: () => "u",
      version: "1",
      transport,
    });
    recorder.record("info", "hello");
    await clock.advance(12_000);
    expect(transport.batches[0]!.events[0]!.text).toBe("hello");
  });
});

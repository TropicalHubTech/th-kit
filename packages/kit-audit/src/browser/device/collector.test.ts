import { describe, expect, it } from "bun:test";
import { vi } from "../../test-kit/vi.ts";
import { HEALTH_LINE_MAX_CHARS } from "../../core/index.ts";
import { boot } from "./test-kit/harness.ts";

describe("minute summary", () => {
  it("closes one line per window with what was fed, and nothing more", async () => {
    const { clock, observers, summaries, sink, collector } = boot();
    observers.emit("longtask", [{ duration: 120 }, { duration: 80 }, { duration: 300 }]);
    await clock.advance(60_000);
    observers.emit("longtask", [{ duration: 70 }]);
    await clock.advance(60_000);

    expect(sink.of("health")).toHaveLength(2);
    expect(summaries()[0]).toMatchObject({
      t0: 0,
      secs: 60,
      rec: "base",
      appV: "1.2.3",
      lt_n: 3,
      lt_ms: 500,
    });
    expect(summaries()[1]).toMatchObject({ t0: 60, lt_n: 1, lt_ms: 70 });
    collector.stop();
  });

  it('a quiet window of a watched signal reads zero, not "unknown"', async () => {
    const { clock, summaries, collector } = boot();
    await clock.advance(60_000);
    expect(summaries()[0]).toMatchObject({ lt_n: 0, lt_ms: 0 });
    collector.stop();
  });

  it("a base-mode minute with the tab hidden the whole time is not written", async () => {
    const { clock, summaries, documentApi, documentTarget, collector } = boot();
    documentApi.visibilityState = "hidden";
    documentTarget.dispatch("visibilitychange");
    await clock.advance(60_000);
    expect(summaries()).toEqual([]);
    collector.stop();
  });

  it("the minute in progress is written when the page is about to vanish, but not under 5 s", async () => {
    const { clock, summaries, collector } = boot();
    await clock.advance(3_000);
    collector.flushWindow();
    expect(summaries()).toEqual([]);
    await clock.advance(9_000);
    collector.flushWindow();
    expect(summaries()).toHaveLength(1);
    expect(summaries()[0]).toMatchObject({ secs: 12 });
    collector.stop();
  });

  it("degrades to `degraded=buffer` when the recorder buffer is filling up, still one line", async () => {
    const { clock, observers, summaries, sink, collector } = boot(
      { gridRows: () => 180 },
      {},
      { buffered: () => 390 },
    );
    observers.emit("longtask", [{ duration: 900 }]);
    await clock.advance(60_000);
    expect(sink.of("health")).toHaveLength(1);
    const [summary] = summaries();
    expect(summary).toMatchObject({ degraded: "buffer", lt_n: 1, secs: 60 });
    expect(sink.of("health")[0]!.length).toBeLessThanOrEqual(HEALTH_LINE_MAX_CHARS);
    collector.stop();
  });

  it("a missing API only makes its field absent: nothing throws and the line is still written", async () => {
    const { clock, summaries, collector } = boot(
      {},
      {
        Observer: undefined,
        performance: undefined,
        navigator: undefined,
        requestFrame: undefined,
        requestIdle: undefined,
        document: undefined,
        window: undefined,
      },
    );
    await clock.advance(60_000);
    const [summary] = summaries();
    expect(summary).toMatchObject({ t0: 0, secs: 60 });
    expect(summary).not.toHaveProperty("lt_n");
    expect(summary).not.toHaveProperty("fps");
    expect(summary).not.toHaveProperty("heapPk_mb");
    collector.stop();
  });
});

describe("remote switch and own cost", () => {
  it("writes nothing while `enabled()` says no, and again when it says yes", async () => {
    let on = false;
    const { clock, summaries, collector } = boot({}, {}, { enabled: () => on });
    await clock.advance(60_000);
    expect(summaries()).toEqual([]);
    on = true;
    await clock.advance(60_000);
    expect(summaries()).toHaveLength(1);
    collector.stop();
  });

  it("a switch that throws counts as on, like the recorder", async () => {
    const { clock, summaries, collector } = boot(
      {},
      {},
      {
        enabled: () => {
          throw new Error("flag service down");
        },
      },
    );
    await clock.advance(60_000);
    expect(summaries()).toHaveLength(1);
    collector.stop();
  });

  it("charges the time of its own callbacks to `self_ms` (written in full mode)", async () => {
    let tick = 0;
    // Every read of the clock moves it 10 ms: each guarded callback "costs" 10 ms.
    const { clock, observers, summaries, collector } = boot({}, { perfNow: () => (tick += 10) });
    collector.handle.recordFull(5);
    observers.emit("longtask", [{ duration: 100 }, { duration: 100 }]);
    await clock.advance(20_000);
    expect(summaries()[0]!.self_ms).toBeGreaterThanOrEqual(10);
    collector.stop();
  });

  it("a throwing group never reaches the page", async () => {
    const { clock, observers, summaries, collector } = boot();
    expect(() =>
      observers.emit("longtask", [{ duration: Number.NaN }, null as never]),
    ).not.toThrow();
    await clock.advance(60_000);
    expect(summaries()).toHaveLength(1);
    collector.stop();
  });
});

describe("alerts", () => {
  it("calls `onAlert` once per alert, and a throwing handler never reaches the page", async () => {
    const onAlert = vi.fn(() => {
      throw new Error("handler bug");
    });
    const { clock, observers, collector } = boot({ onAlert });
    for (let minute = 0; minute < 4; minute += 1) {
      observers.emit("longtask", [{ duration: 7_000 }]);
      await clock.advance(60_000);
    }
    expect(onAlert).toHaveBeenCalledTimes(1);
    expect(onAlert).toHaveBeenCalledWith(expect.objectContaining({ rule: "stalled-time" }));
    collector.stop();
  });

  it("the rules can be turned off", async () => {
    const onAlert = vi.fn();
    const { clock, observers, collector } = boot({
      onAlert,
      alertRules: { stalledTime: { enabled: false } },
    });
    for (let minute = 0; minute < 4; minute += 1) {
      observers.emit("longtask", [{ duration: 7_000 }]);
      await clock.advance(60_000);
    }
    expect(onAlert).not.toHaveBeenCalled();
    collector.stop();
  });
});

describe("on-demand recording", () => {
  it("densifies what is already on: short window, `rec=full`, back to base on time; it never turns a group on", async () => {
    let control: (minutes: number) => void = () => undefined;
    const { clock, observers, summaries, collector } = boot({
      recordFull: (fn) => {
        control = fn;
      },
      allGroups: false,
      groups: { health: true, longTasks: true },
    });
    control(2);
    await clock.advance(20_000);
    expect(summaries()[0]).toMatchObject({
      secs: 20,
      rec: "full",
      recUntil_s: 120,
    });
    expect(observers.inits.map((init) => init.type).sort()).toEqual([
      "long-animation-frame",
      "longtask",
    ]);

    await clock.advance(120_000);
    const last = summaries().at(-1)!;
    expect(last.rec).toBe("base");
    expect(last).not.toHaveProperty("recUntil_s");
    collector.stop();
  });

  it("`handle.recordFull` is the same controller", async () => {
    const { clock, summaries, collector } = boot();
    collector.handle.recordFull(1);
    await clock.advance(20_000);
    expect(summaries()[0]).toMatchObject({ rec: "full" });
    collector.handle.recordFull(Number.NaN); // ignored
    collector.stop();
  });
});

describe("switches and teardown", () => {
  it("`enabled: false` installs nothing, whatever the groups say", async () => {
    const off = boot({ enabled: false });
    expect(off.observers.active).toBe(0);
    expect(off.clock.timers.size).toBe(0);
    off.collector.stop();
  });

  it("a group turned off is not installed", () => {
    const { observers, collector } = boot({ groups: { longTasks: false } });
    expect(observers.inits.some((init) => init.type === "longtask")).toBe(false);
    collector.stop();
  });

  it("stop removes every observer, listener, timer and frame", async () => {
    const { clock, observers, documentTarget, windowTarget, collector } = boot(
      {
        groups: { navigation: false },
        probe: { url: "/api/health" },
      },
      {
        navigator: {
          onLine: true,
          connection: { effectiveType: "4g", rtt: 50 },
        },
        fetch: (async () => ({ status: 200 })) as never,
      },
    );
    await clock.advance(20_000);
    expect(observers.active).toBeGreaterThan(0);
    expect(documentTarget.count + windowTarget.count).toBeGreaterThan(0);

    collector.stop();
    expect(observers.active).toBe(0);
    expect(documentTarget.count).toBe(0);
    expect(windowTarget.count).toBe(0);
    expect(clock.timers.size).toBe(0);
    expect(clock.frames.size).toBe(0);
    collector.stop(); // twice is fine
  });
});

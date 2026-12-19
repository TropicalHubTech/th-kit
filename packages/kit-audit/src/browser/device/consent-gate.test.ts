import { describe, expect, it } from "bun:test";
import { boot } from "./test-kit/harness.ts";
import { settle } from "./test-kit/kit.ts";

describe("revoking consent takes effect at once", () => {
  it("revoked at 10 s and the page closes: no line of any kind is written", async () => {
    let allowed = true;
    const { clock, observers, sink, collector } = boot({
      consent: () => allowed,
      groups: { profile: true },
    });
    await settle();
    await clock.advance(10_000);
    const written = sink.lines.length;
    allowed = false;
    // The page closes before the next window tick (up to 60 s away).
    collector.flushWindow();
    await clock.advance(5_000);
    expect(sink.lines).toHaveLength(written);
    expect(sink.of("health")).toEqual([]);
    expect(observers.active).toBe(0);
    collector.stop();
  });

  it("a pending promise keeps the last answer and closes the gate when it settles on false", async () => {
    let answer: Promise<boolean> = Promise.resolve(true);
    const { clock, sink, observers, collector } = boot({
      consent: () => answer,
    });
    await settle();
    await clock.advance(20_000);
    expect(observers.active).toBeGreaterThan(0);
    answer = Promise.resolve(false);
    collector.handle.setConsent(true);
    await settle();
    const written = sink.lines.length;
    expect(observers.active).toBe(0);
    collector.flushWindow();
    await settle();
    expect(sink.lines).toHaveLength(written);
    expect(sink.of("health")).toEqual([]);
    collector.stop();
  });

  it("setConsent(false) stops everything even though consent() still says yes; setConsent(true) resumes", async () => {
    const { clock, sink, observers, documentTarget, collector } = boot({
      consent: () => true,
    });
    await settle();
    await clock.advance(20_000);
    collector.handle.setConsent(false);
    expect(observers.active).toBe(0);
    expect(documentTarget.count).toBe(0);
    collector.flushWindow();
    await clock.advance(5 * 60_000);
    expect(sink.of("health")).toEqual([]);
    collector.handle.setConsent(true);
    expect(observers.active).toBeGreaterThan(0);
    collector.stop();
  });
});

describe("what happened before consent is never read", () => {
  it("a run that starts after a denial ignores entries that began earlier", async () => {
    let allowed = false;
    const { clock, observers, summaries, collector } = boot({
      consent: () => allowed,
    });
    await settle();
    await clock.advance(30_000);
    allowed = true;
    await clock.advance(60_000);
    // A buffered replay: one old long task, one new.
    observers.emit("longtask", [
      { duration: 900, startTime: 1_000 },
      { duration: 100, startTime: 95_000 },
    ]);
    await clock.advance(60_000);
    expect(summaries().at(-1)).toMatchObject({ lt_n: 1, lt_ms: 100 });
    collector.stop();
  });

  it("does not write the initial load again when consent returns", async () => {
    let allowed = true;
    const { clock, performanceApi, sink, collector } = boot({
      consent: () => allowed,
      groups: { navigation: true },
    });
    performanceApi.entries["navigation"] = [
      { startTime: 0, responseStart: 120, loadEventEnd: 900 },
    ];
    await settle();
    await clock.advance(10_000);
    const written = sink.lines.filter((line) => line.text.includes("phase=load")).length;
    expect(written).toBe(1);
    allowed = false;
    await clock.advance(60_000);
    allowed = true;
    await clock.advance(120_000);
    expect(sink.lines.filter((line) => line.text.includes("phase=load"))).toHaveLength(written);
    collector.stop();
  });

  it("a load that was already over when consent first arrived is not collected", async () => {
    const { clock, performanceApi, sink, collector } = boot({
      consent: () => Promise.resolve(true),
      groups: { navigation: true },
    });
    performanceApi.entries["navigation"] = [
      { startTime: 0, responseStart: 120, loadEventEnd: 900 },
    ];
    await settle();
    await clock.advance(10_000);
    expect(sink.lines.filter((l) => l.text.includes("phase=load"))).toEqual([]);
    collector.stop();
  });
});

describe("closing windows", () => {
  it("a tab that only goes to the background does not close the window; repeated page closes write one line", async () => {
    const { clock, documentApi, documentTarget, summaries, collector } = boot();
    await clock.advance(20_000);
    documentApi.visibilityState = "hidden";
    documentTarget.dispatch("visibilitychange");
    expect(summaries()).toEqual([]);
    collector.flushWindow();
    expect(summaries()).toHaveLength(1);
    await clock.advance(10_000);
    collector.flushWindow();
    expect(summaries()).toHaveLength(1);
    collector.stop();
  });
});

describe("the device line", () => {
  const profileOptions = { groups: { profile: true } };

  it("is written again after a revocation that came before it was written", async () => {
    let allowed = true;
    const { clock, sink, collector } = boot({
      ...profileOptions,
      consent: () => allowed,
    });
    await settle();
    allowed = false;
    await clock.advance(60_000);
    expect(sink.of("device")).toEqual([]);
    allowed = true;
    await clock.advance(60_000);
    await clock.advance(5_000);
    expect(sink.of("device")).toHaveLength(1);
    collector.stop();
  });

  it("waits for the remote switch instead of being lost, and is written once it is back", async () => {
    let enabled = false;
    const { clock, sink, collector } = boot(
      profileOptions,
      {},
      {
        enabled: () => enabled,
      },
    );
    await clock.advance(70_000);
    expect(sink.of("device")).toEqual([]);
    enabled = true;
    await clock.advance(40_000);
    expect(sink.of("device")).toHaveLength(1);
    collector.stop();
  });

  it("a profile read that rejects still states the collection policy and raises nothing", async () => {
    const { clock, sink, collector } = boot(profileOptions, (browser) => ({
      navigator: {
        ...browser.env.navigator,
        get userAgentData(): never {
          throw new Error("blocked");
        },
      },
    }));
    await clock.advance(5_000);
    expect(sink.of("device")).toHaveLength(1);
    expect(sink.of("device")[0]).toContain("coleta=");
    collector.stop();
  });
});

describe("timers and listeners", () => {
  it("a full-recording request made before the gate answers applies when it does", async () => {
    let release!: (value: boolean) => void;
    const gate = new Promise<boolean>((resolve) => {
      release = resolve;
    });
    const { clock, summaries, collector } = boot({ consent: () => gate });
    collector.handle.recordFull(10);
    release(true);
    await settle();
    await clock.advance(20_000);
    expect(summaries()[0]).toMatchObject({ rec: "full" });
    collector.stop();
  });

  it("control during a window never doubles the chain of timers", async () => {
    const { clock, collector } = boot();
    const before = clock.timers.size;
    collector.handle.recordFull(5);
    collector.handle.recordFull(5);
    expect(clock.timers.size).toBe(before);
    collector.stop();
    expect(clock.timers.size).toBe(0);
  });

  it("activity listeners are installed only when a group needs them", async () => {
    const quiet = boot({ allGroups: false, groups: { memory: true } });
    expect(quiet.documentTarget.listeners.has("pointerdown")).toBe(false);
    expect(quiet.documentTarget.listeners.has("visibilitychange")).toBe(false);
    quiet.collector.stop();
    const watched = boot({
      allGroups: false,
      groups: { health: true, probe: true },
      probe: { url: "/api/ping" },
    });
    expect(watched.documentTarget.listeners.has("pointerdown")).toBe(true);
    watched.collector.stop();
  });
});

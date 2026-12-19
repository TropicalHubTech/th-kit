import { describe, expect, it } from "bun:test";
import { vi } from "../../test-kit/vi.ts";
import { parseDeviceLine } from "../../core/index.ts";
import { startDeviceCollector } from "./collector.ts";
import { boot } from "./test-kit/harness.ts";
import { createFakeBrowser, createFakeWorker, createSink, settle } from "./test-kit/kit.ts";
import type { DeviceOptions } from "./types.ts";

/** Starts a collector whose environment records every property anyone reads. */
function bootWatched(options: DeviceOptions) {
  const browser = createFakeBrowser();
  const reads: string[] = [];
  const watched = new Proxy(browser.env, {
    get(target, key, receiver) {
      reads.push(String(key));
      return Reflect.get(target, key, receiver);
    },
    ownKeys(target) {
      reads.push("<keys>");
      return Reflect.ownKeys(target);
    },
  });
  const sink = createSink();
  const collector = startDeviceCollector({
    options: { ...options, env: watched },
    timers: {
      now: browser.env.now,
      setTimer: browser.env.setTimer,
      clearTimer: browser.env.clearTimer,
    },
    record: sink.record,
    buffered: () => 0,
    sessionId: "s1",
    sessionStartedAt: browser.env.now(),
    version: "1",
  });
  return { ...browser, reads, sink, collector };
}

describe("everything starts off", () => {
  it("with no group on, no browser API is read and nothing is scheduled", async () => {
    for (const options of [
      {},
      { groups: {} },
      { groups: { health: false } },
      { allGroups: false },
    ]) {
      const { reads, clock, sink, collector } = bootWatched(options);
      await clock.advance(10 * 60_000);
      expect(reads).toEqual([]);
      expect(clock.timers.size).toBe(0);
      expect(sink.lines).toEqual([]);
      collector.stop();
    }
  });

  it("with the global browser APIs spied, the audit with `device: {}` touches none of them", async () => {
    const { startBrowserAudit } = await import("../browser-audit.ts");
    const observer = vi.fn();
    const worker = vi.fn();
    const fetchSpy = vi.fn(async () => ({ status: 200 }) as Response);
    const frame = vi.fn();
    vi.stubGlobal("PerformanceObserver", observer);
    vi.stubGlobal("Worker", worker);
    vi.stubGlobal("fetch", fetchSpy);
    vi.stubGlobal("requestAnimationFrame", frame);
    try {
      const audit = startBrowserAudit({
        userId: () => "u",
        version: "1",
        transport: { send: async () => ({ ok: true }) },
        captures: { fetch: false, xhr: false, navigation: false },
        device: {},
      });
      await settle();
      audit.stop();
      expect(observer).not.toHaveBeenCalled();
      expect(worker).not.toHaveBeenCalled();
      expect(fetchSpy).not.toHaveBeenCalled();
      // The only frame request is the audit's own "opened the screen" one, not the collector's.
      expect(frame.mock.calls.length).toBeLessThanOrEqual(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("the explicit opt-in groups stay untouched by `allGroups`: their browser APIs are never constructed", async () => {
    const { startBrowserAudit } = await import("../browser-audit.ts");
    const pressure = vi.fn();
    const reporting = vi.fn();
    vi.stubGlobal("PressureObserver", pressure);
    vi.stubGlobal("ReportingObserver", reporting);
    try {
      for (const device of [{}, { allGroups: true }]) {
        const audit = startBrowserAudit({
          userId: () => "u",
          version: "1",
          transport: { send: async () => ({ ok: true }) },
          captures: { fetch: false, xhr: false, navigation: false },
          device,
        });
        await settle();
        audit.stop();
      }
      expect(pressure).not.toHaveBeenCalled();
      expect(reporting).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("each group switches on only its own part", async () => {
    const longTasksOnly = boot({
      allGroups: false,
      groups: { health: true, longTasks: true },
    });
    expect(longTasksOnly.observers.inits.map((init) => init.type).sort()).toEqual([
      "long-animation-frame",
      "longtask",
    ]);
    expect(longTasksOnly.clock.frames.size).toBe(0);
    longTasksOnly.collector.stop();

    const worker = createFakeWorker([50, 50, 50]);
    const benchOnly = boot(
      { allGroups: false, groups: { benchmark: true } },
      { createWorker: worker.create },
    );
    await benchOnly.clock.advance(5_000);
    expect(benchOnly.observers.inits).toEqual([]);
    expect(worker.state.created).toBe(1);
    benchOnly.collector.stop();

    const fetchSpy = vi.fn(async () => ({ status: 200 }));
    const probeOnly = boot(
      {
        allGroups: false,
        groups: { health: true, probe: true },
        probe: { url: "/api/ping" },
      },
      { fetch: fetchSpy as never },
    );
    await probeOnly.clock.advance(40_000);
    expect(probeOnly.observers.inits).toEqual([]);
    expect(fetchSpy).toHaveBeenCalled();
    probeOnly.collector.stop();

    // A probe option without the group on does nothing.
    const fetchIdle = vi.fn(async () => ({ status: 200 }));
    const idle = boot(
      {
        allGroups: false,
        groups: { health: true, longTasks: true },
        probe: { url: "/api/ping" },
      },
      { fetch: fetchIdle as never },
    );
    await idle.clock.advance(120_000);
    expect(fetchIdle).not.toHaveBeenCalled();
    idle.collector.stop();
  });

  it("`allGroups` turns everything on and a group set to false stays off", async () => {
    const all = boot({ allGroups: true });
    const types = new Set(all.observers.inits.map((init) => init.type));
    for (const type of [
      "longtask",
      "long-animation-frame",
      "event",
      "largest-contentful-paint",
      "layout-shift",
      "paint",
    ]) {
      expect(types.has(type)).toBe(true);
    }
    all.collector.stop();

    const withoutResponsiveness = boot({
      allGroups: true,
      groups: { responsiveness: false },
    });
    expect(withoutResponsiveness.observers.inits.some((init) => init.type === "event")).toBe(false);
    withoutResponsiveness.collector.stop();
  });
});

describe("the record says what is collected", () => {
  it("writes a minimal `device` line with `coleta` and `consent` when the profile is off", async () => {
    const { sink, collector } = boot({
      allGroups: false,
      groups: { health: true, longTasks: true, responsiveness: true },
    });
    const line = parseDeviceLine(sink.of("device")[0]!);
    expect(line).toEqual({
      coleta: ["saude", "travas", "resp"],
      consent: "none",
    });
    expect(sink.of("device")).toHaveLength(1);
    collector.stop();
  });

  it("the full profile carries the same fields", async () => {
    const { clock, sink, collector } = boot({
      allGroups: false,
      groups: { profile: true, health: true },
      consent: () => true,
    });
    await settle();
    await clock.advance(5_000);
    expect(parseDeviceLine(sink.of("device")[0]!)).toMatchObject({
      coleta: ["perfil", "saude"],
      consent: "on",
    });
    collector.stop();
  });
});

describe("consent gate", () => {
  it("false at the start: nothing is read, installed or written; true at a later window starts it", async () => {
    let allowed = false;
    const { reads, clock, observers, sink, collector } = bootWatched({
      allGroups: true,
      consent: () => allowed,
    });
    await settle();
    await clock.advance(3 * 60_000);
    expect(reads).toEqual([]);
    expect(observers.active).toBe(0);
    expect(sink.lines).toEqual([]);

    allowed = true;
    await clock.advance(60_000);
    expect(observers.active).toBeGreaterThan(0);
    collector.stop();
  });

  it("a throw or a rejection counts as no", async () => {
    for (const consent of [
      () => {
        throw new Error("cmp down");
      },
      () => Promise.reject(new Error("cmp down")),
      () => "yes" as unknown as boolean,
    ]) {
      const { reads, clock, collector } = bootWatched({
        allGroups: true,
        consent,
      });
      await settle();
      await clock.advance(2 * 60_000);
      expect(reads).toEqual([]);
      collector.stop();
    }
  });

  it("a revocation in the middle of the session uninstalls everything and writes nothing more; a new yes resumes", async () => {
    let allowed = true;
    const worker = createFakeWorker([50, 50, 50]);
    const fetchSpy = vi.fn(async () => ({ status: 200 }));
    const { clock, observers, documentTarget, windowTarget, sink, summaries, collector } = boot(
      {
        allGroups: true,
        groups: { profile: false },
        consent: () => allowed,
        probe: { url: "/api/ping" },
      },
      { createWorker: worker.create, fetch: fetchSpy as never },
    );
    await settle();
    observers.emit("longtask", [{ duration: 50 }]);
    await clock.advance(60_000);
    expect(summaries()).toHaveLength(1);
    expect(observers.active).toBeGreaterThan(0);

    allowed = false;
    const before = sink.lines.length;
    await clock.advance(60_000);
    const probes = fetchSpy.mock.calls.length;
    expect(observers.active).toBe(0);
    expect(documentTarget.count).toBe(0);
    expect(windowTarget.count).toBe(0);
    expect(clock.frames.size).toBe(0);
    // Only the consent timer is left.
    expect(clock.timers.size).toBe(1);
    await clock.advance(10 * 60_000);
    expect(sink.lines.length).toBe(before);
    expect(fetchSpy.mock.calls.length).toBe(probes);
    collector.flushWindow();
    expect(sink.lines.length).toBe(before);

    allowed = true;
    await clock.advance(60_000);
    expect(observers.active).toBeGreaterThan(0);
    await clock.advance(60_000);
    expect(sink.of("health").length).toBeGreaterThan(1);
    collector.stop();
    expect(observers.active).toBe(0);
    expect(clock.timers.size).toBe(0);
  });

  it("a running benchmark worker is not left behind when consent is revoked", async () => {
    let allowed = true;
    const worker = createFakeWorker("never");
    const { clock, collector } = boot(
      { allGroups: false, groups: { benchmark: true }, consent: () => allowed },
      { createWorker: worker.create },
    );
    await settle();
    await clock.advance(4_000);
    expect(worker.state.created).toBe(1);
    allowed = false;
    await clock.advance(60_000);
    expect(worker.state.terminated).toBe(1);
    expect(worker.state.revoked).toBe(1);
    collector.stop();
  });
});

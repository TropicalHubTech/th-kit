import { describe, expect, it } from "bun:test";
import { parseBenchLine } from "../../core/index.ts";
import { BENCH_WORKER_SOURCE } from "./bench.ts";
import { startDeviceCollector } from "./collector.ts";
import { createFakeBrowser, createFakeWorker, createSink } from "./test-kit/kit.ts";
import type { DeviceEnv } from "./env.ts";

const HOUR = 3_600_000;

function boot(envOverrides: Partial<DeviceEnv>) {
  const browser = createFakeBrowser(envOverrides);
  const sink = createSink();
  const collector = startDeviceCollector({
    options: { groups: { benchmark: true }, env: browser.env },
    timers: browser.env,
    record: sink.record,
    buffered: () => sink.lines.length,
    sessionId: "s1",
    sessionStartedAt: browser.env.now(),
    version: "1.0.0",
  });
  return { ...browser, sink, collector };
}

describe("benchmark", () => {
  it("runs in a worker whose url is revoked and whose thread ends, and writes the index", async () => {
    const worker = createFakeWorker([50, 52, 51]);
    const { clock, sink, collector } = boot({ createWorker: worker.create });
    await clock.advance(4_000);
    const bench = parseBenchLine(sink.of("bench")[0]!);
    expect(bench).toMatchObject({
      idx: 196,
      worker: true,
      runs_ms: [50, 52, 51],
    });
    expect(worker.state).toMatchObject({
      created: 1,
      terminated: 1,
      revoked: 1,
    });
    expect(BENCH_WORKER_SOURCE).not.toMatch(/fetch|XMLHttpRequest|importScripts/);
    collector.stop();
  });

  it("does not run while the page is hidden or the battery is low, and runs once it is fine", async () => {
    const worker = createFakeWorker([100, 100, 100]);
    const { clock, sink, collector, documentApi, env } = boot({
      createWorker: worker.create,
      navigator: {
        onLine: true,
        getBattery: async () => ({ level: 0.15, charging: false }),
      },
    });
    documentApi.visibilityState = "hidden";
    await clock.advance(40_000);
    expect(worker.state.created).toBe(0);

    documentApi.visibilityState = "visible";
    await clock.advance(40_000);
    expect(worker.state.created).toBe(0); // visible, but 15% and not charging

    // Charging again: the same battery now allows it.
    env.navigator!.getBattery = async () => ({ level: 0.15, charging: true });
    collector.stop();
    const again = boot({
      createWorker: worker.create,
      navigator: {
        onLine: true,
        getBattery: async () => ({ level: 0.15, charging: true }),
      },
    });
    await again.clock.advance(5_000);
    expect(worker.state.created).toBe(1);
    expect(sink.of("bench")).toEqual([]);
    again.collector.stop();
  });

  it("says the worker is absent once when it is blocked, and never retries", async () => {
    const worker = createFakeWorker("throw");
    const { clock, sink, collector } = boot({ createWorker: worker.create });
    await clock.advance(10 * 60_000);
    expect(sink.of("bench")).toHaveLength(1);
    expect(parseBenchLine(sink.of("bench")[0]!)).toEqual({ worker: false });
    expect(worker.state.created).toBe(1);
    collector.stop();
  });

  it("without Worker support it says so and does nothing else", async () => {
    const { clock, sink, collector } = boot({ createWorker: undefined });
    await clock.advance(10_000);
    expect(parseBenchLine(sink.of("bench")[0]!)).toEqual({ worker: false });
    collector.stop();
  });

  it("runs at most once an hour and reports the drift against the earlier runs", async () => {
    let timings = [50, 50, 50];
    const worker = createFakeWorker(timings);
    const { clock, sink, collector } = boot({
      createWorker: (source) => {
        const created = worker.create!(source);
        created.worker.postMessage = () =>
          queueMicrotask(() => created.worker.onmessage?.({ data: { timings } }));
        return created;
      },
    });
    await clock.advance(4_000);
    await clock.advance(HOUR - 60_000);
    expect(sink.of("bench")).toHaveLength(1);

    timings = [100, 100, 100]; // the machine got twice as slow
    await clock.advance(10 * 60_000);
    const second = parseBenchLine(sink.of("bench")[1]!)!;
    expect(second.drift_pct).toBe(-50);
    expect(second.cpuCont).toBe(true); // quiet page: nobody pressed anything for 10 s
    collector.stop();
  });

  it("a worker that never answers is abandoned and counted as blocked", async () => {
    const worker = createFakeWorker("never");
    const { clock, sink, collector } = boot({ createWorker: worker.create });
    await clock.advance(10_000);
    expect(worker.state).toMatchObject({ terminated: 1, revoked: 1 });
    expect(parseBenchLine(sink.of("bench")[0]!)).toEqual({ worker: false });
    collector.stop();
  });
});

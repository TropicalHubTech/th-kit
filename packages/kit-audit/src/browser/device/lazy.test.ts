import { describe, expect, it } from "bun:test";
import { vi } from "../../test-kit/vi.ts";
import type { DeviceCollector, DeviceCollectorArgs } from "./collector.ts";
import { startLazyDeviceCollector, type CollectorLoader } from "./lazy.ts";

const args: DeviceCollectorArgs = {
  options: { groups: { health: true } },
  timers: { now: () => 0, setTimer: () => 0, clearTimer: () => undefined },
  record: () => undefined,
  buffered: () => 0,
  sessionId: "s",
  sessionStartedAt: 0,
  version: "v",
};

/** A collector that only logs what it is asked, and a loader the test resolves by hand. */
function setup() {
  const log: string[] = [];
  const startedWith: DeviceCollectorArgs[] = [];
  const collector: DeviceCollector = {
    handle: {
      setConsent: (allowed) => log.push(`consent:${allowed}`),
      recordFull: (minutes) => log.push(`full:${minutes}`),
    },
    hooks: {
      onCall: (call) => log.push(`call:${call.path}`),
      onError: (kind) => log.push(`error:${kind}`),
      onSpan: (label) => log.push(`span:${label}`),
    },
    flushWindow: () => log.push("flush"),
    stop: () => log.push("stop"),
  };
  let resolve!: (value: Awaited<ReturnType<CollectorLoader>>) => void;
  let reject!: (reason: unknown) => void;
  const loader: CollectorLoader = () =>
    new Promise((ok, fail) => {
      resolve = ok;
      reject = fail;
    });
  const load = async () => {
    resolve({
      startDeviceCollector: (given: DeviceCollectorArgs) => {
        startedWith.push(given);
        return collector;
      },
    });
    await vi.dynamicImportSettled();
    await Promise.resolve();
  };
  return {
    log,
    startedWith,
    loader,
    load,
    reject: () => reject(new Error("x")),
  };
}

const call = { path: "/a", method: "GET", status: 200, ms: 5 } as never;

describe("startLazyDeviceCollector", () => {
  it("queues what happens before the chunk arrives and replays it in order", async () => {
    const t = setup();
    const lazy = startLazyDeviceCollector(args, t.loader);
    lazy.handle.recordFull(5);
    lazy.hooks.onError?.("js");
    lazy.hooks.onCall?.(call);
    lazy.hooks.onSpan?.("load", 1);
    expect(t.log).toEqual([]);
    await t.load();
    expect(t.log).toEqual(["full:5", "error:js", "call:/a", "span:load"]);
    lazy.hooks.onError?.("rejection");
    expect(t.log.at(-1)).toBe("error:rejection");
  });

  it("a revocation while loading is immediate: the queue is dropped and nothing is replayed", async () => {
    const t = setup();
    const lazy = startLazyDeviceCollector(args, t.loader);
    lazy.hooks.onCall?.(call);
    lazy.handle.recordFull(5);
    lazy.handle.setConsent(false);
    lazy.hooks.onCall?.(call); // after the revocation nothing is kept either
    lazy.hooks.onError?.("js");
    await t.load();
    expect(t.log).toEqual([]);
    expect(t.startedWith[0]!.startDenied).toBe(true);
  });

  it("consent revoked and given back while loading starts denied, then grants, so the past is never read", async () => {
    const t = setup();
    const lazy = startLazyDeviceCollector(args, t.loader);
    lazy.handle.setConsent(false);
    lazy.handle.setConsent(true);
    lazy.hooks.onError?.("js");
    await t.load();
    expect(t.startedWith[0]!.startDenied).toBe(true);
    expect(t.log).toEqual(["consent:true", "error:js"]);
  });

  it("a revocation after loading goes straight to the collector", async () => {
    const t = setup();
    const lazy = startLazyDeviceCollector(args, t.loader);
    await t.load();
    lazy.handle.setConsent(false);
    expect(t.log).toEqual(["consent:false"]);
  });

  it("stop before the chunk arrives never starts the collector and keeps nothing", async () => {
    const t = setup();
    const lazy = startLazyDeviceCollector(args, t.loader);
    lazy.hooks.onCall?.(call);
    lazy.flushWindow(); // nothing collected yet: neither throws nor waits
    lazy.stop();
    lazy.stop();
    await t.load();
    expect(t.startedWith).toEqual([]);
    expect(t.log).toEqual([]);
    lazy.hooks.onCall?.(call);
    lazy.handle.recordFull(1);
    expect(t.log).toEqual([]);
  });

  it("stop after loading stops the collector once", async () => {
    const t = setup();
    const lazy = startLazyDeviceCollector(args, t.loader);
    await t.load();
    lazy.stop();
    lazy.stop();
    expect(t.log).toEqual(["stop"]);
  });

  it("a chunk that fails to load leaves the handle inert, without retrying", async () => {
    const t = setup();
    const loader = vi.fn(t.loader);
    const lazy = startLazyDeviceCollector(args, loader);
    lazy.hooks.onCall?.(call);
    t.reject();
    await vi.dynamicImportSettled();
    await Promise.resolve();
    expect(() => {
      lazy.handle.recordFull(5);
      lazy.handle.setConsent(false);
      lazy.hooks.onError?.("js");
      lazy.flushWindow();
      lazy.stop();
    }).not.toThrow();
    expect(lazy.hooks.ignoreUrl?.("/x")).toBe(false);
    expect(loader).toHaveBeenCalledTimes(1);
    expect(t.log).toEqual([]);
  });

  it("a loader that throws at once counts as a failed load", async () => {
    const lazy = startLazyDeviceCollector(args, () => {
      throw new Error("boom");
    });
    await vi.dynamicImportSettled();
    await Promise.resolve();
    expect(() => lazy.hooks.onCall?.(call)).not.toThrow();
  });
});

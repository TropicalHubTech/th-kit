import { describe, expect, it } from "bun:test";
import { vi } from "../../test-kit/vi.ts";
import { formatLoadLine } from "../../core/index.ts";
import { collectPtBR } from "./locale.ts";
import type { ElementLike } from "./env.ts";
import { navigationLoad, resourceLoad } from "./navigation.ts";
import { boot } from "./test-kit/harness.ts";

/** Boots a collector already recording everything, with 20 s windows. */
function bootFull(...args: Parameters<typeof boot>) {
  const started = boot(...args);
  started.collector.handle.recordFull(30);
  return started;
}

const target = (attributes: Record<string, string | null>, tagName = "BUTTON"): ElementLike => ({
  tagName,
  getAttribute: (name) => attributes[name] ?? null,
});

describe("responsiveness", () => {
  it("writes the percentiles and the worst event with a target that is never text", async () => {
    const { clock, observers, summaries, sink, collector } = bootFull();
    observers.emit("event", [
      {
        name: "click",
        duration: 80,
        interactionId: 1,
        target: target({ "data-testid": "save-btn" }),
      },
      // Same interaction, a later and slower phase: only the worst of each interaction counts.
      {
        name: "pointerup",
        duration: 640,
        interactionId: 1,
        target: target({ "data-testid": "save-btn" }),
      },
      {
        name: "keydown",
        duration: 120,
        interactionId: 2,
        target: target({ role: "textbox" }, "INPUT"),
      },
      {
        name: "click",
        duration: 50,
        interactionId: 3,
        target: target({}, "DIV"),
      },
      // Not an interaction (no id): ignored.
      { name: "mousemove", duration: 900, interactionId: 0, target: target({}) },
    ]);
    await clock.advance(20_000);
    expect(summaries()[0]).toMatchObject({
      inp50_ms: 120,
      inp95_ms: 640,
      worstEv: "pointerup",
      worstTgt: "save-btn",
      worstEv_ms: 640,
    });
    expect(sink.of("health")[0]).not.toMatch(/textbox|DIV/i);
    collector.stop();
  });

  it("a role or a tag stands in for a missing test id; text and values are never read", async () => {
    const { clock, observers, summaries, collector } = bootFull();
    const leaky = {
      tagName: "INPUT",
      value: "my-secret-password",
      textContent: "private text",
      getAttribute: () => null,
    };
    observers.emit("event", [{ name: "keydown", duration: 300, interactionId: 9, target: leaky }]);
    await clock.advance(20_000);
    expect(summaries()[0]!.worstTgt).toBe("input");
    collector.stop();
  });

  it("measures a named action up to the next painted frame", async () => {
    const { clock, env, summaries, collector } = bootFull();
    const startedAt = env.now();
    collector.hooks.onSpan?.("save-order", startedAt);
    clock.time += 40;
    clock.frame(0);
    clock.frame(30); // the second frame is the painted one
    await clock.advance(20_000);
    expect(summaries()[0]!.actions).toEqual([{ name: "save-order", ms: 70, n: 1 }]);
    collector.stop();
  });
});

describe("long tasks and long animation frames", () => {
  it("names the scripts by file, with no host, no query and no hash", async () => {
    const { clock, observers, summaries, sink, collector } = bootFull();
    observers.emit("long-animation-frame", [
      {
        duration: 180,
        scripts: [
          {
            sourceURL: "https://cdn.example.com/assets/app.js?token=abc123#x",
            duration: 140,
          },
          { sourceFunctionName: "renderGrid", duration: 30 },
        ],
      },
    ]);
    await clock.advance(20_000);
    expect(summaries()[0]).toMatchObject({ loaf_n: 1, loafMax_ms: 180 });
    expect(summaries()[0]!.loafTop).toEqual([
      { name: "app.js", ms: 140 },
      { name: "renderGrid", ms: 30 },
    ]);
    expect(sink.of("health")[0]).not.toMatch(/token|abc123|cdn\.example/);
    collector.stop();
  });

  it("a browser without the entry type leaves the long task fields absent", async () => {
    const { clock, summaries, collector } = bootFull({}, { Observer: undefined });
    await clock.advance(20_000);
    expect(summaries()[0]).not.toHaveProperty("lt_n");
    collector.stop();
  });
});

describe("fluidity", () => {
  it("counts slow (over 50 ms) and frozen (over 200 ms) frames in short bursts", async () => {
    const { clock, summaries, collector } = bootFull();
    await clock.advance(8_000); // first burst starts
    clock.frame(0);
    for (let i = 0; i < 60; i += 1) clock.frame(16);
    clock.frame(80); // slow
    clock.frame(300); // frozen (also slow)
    for (let i = 0; i < 100; i += 1) clock.frame(16);
    clock.frame(16); // past 2 s: the burst ends
    await clock.advance(20_000);
    const summary = summaries().find((item) => item.fps !== undefined)!;
    expect(summary.fps).toBeGreaterThan(30);
    expect(summary.fps).toBeLessThan(62);
    expect(summary.slowFr_pct).toBeGreaterThan(0);
    expect(summary.frozen_n).toBe(1);
    collector.stop();
  });

  it("does not run the frame loop while the tab is hidden, and stops it with the collector", async () => {
    const { clock, documentApi, collector } = boot();
    documentApi.visibilityState = "hidden";
    await clock.advance(30_000);
    expect(clock.frames.size).toBe(0);
    documentApi.visibilityState = "visible";
    await clock.advance(8_000);
    expect(clock.frames.size).toBe(1);
    collector.stop();
    expect(clock.frames.size).toBe(0);
  });
});

describe("web vitals", () => {
  it("reads LCP with element and slowest phase, CLS by session window, FCP and TTFB", async () => {
    const { clock, observers, performanceApi, summaries, collector } = bootFull({}, (kit) => {
      kit.performanceApi.entries["navigation"] = [{ responseStart: 210 }];
      kit.performanceApi.entries["name:https://app.example.com/hero.png"] = [
        { requestStart: 300, responseEnd: 1900, startTime: 300 },
      ];
      return {};
    });
    void performanceApi;
    observers.emit("largest-contentful-paint", [
      {
        renderTime: 2100,
        element: { tagName: "IMG" },
        url: "https://app.example.com/hero.png",
      },
    ]);
    observers.emit("layout-shift", [
      { value: 0.05, startTime: 1000 },
      { value: 0.03, startTime: 1500 },
      { value: 0.5, startTime: 1600, hadRecentInput: true }, // after a key press: does not count
      { value: 0.02, startTime: 9000 }, // new session window, smaller
    ]);
    observers.emit("paint", [{ name: "first-contentful-paint", startTime: 640 }]);
    await clock.advance(20_000);
    expect(summaries()[0]).toMatchObject({
      lcp_ms: 2100,
      lcpEl: "img",
      lcpPh: "loadtime",
      cls_milli: 80,
      fcp_ms: 640,
      ttfb_ms: 210,
    });
    collector.stop();
  });
});

describe("memory", () => {
  it("samples the heap and reports peak and limit", async () => {
    const { clock, summaries, collector } = bootFull();
    await clock.advance(20_000);
    expect(summaries()[0]).toMatchObject({ heapPk_mb: 100, heapLim_mb: 2048 });
    collector.stop();
  });

  it("asks the browser for its own measurement only on a cross-origin isolated page, and splits page from the rest", async () => {
    const measure = vi.fn(async () => ({
      bytes: 300 * 1024 * 1024,
      breakdown: [
        {
          bytes: 200 * 1024 * 1024,
          attribution: [{ url: "https://app.example.com/x" }],
        },
        {
          bytes: 100 * 1024 * 1024,
          attribution: [{ url: "https://ads.example.net/y" }],
        },
      ],
    }));
    const notIsolated = bootFull({}, (kit) => {
      kit.performanceApi.measureUserAgentSpecificMemory = measure;
      return {};
    });
    await notIsolated.clock.advance(320_000);
    expect(measure).not.toHaveBeenCalled();
    notIsolated.collector.stop();

    const isolated = bootFull({}, (kit) => {
      kit.performanceApi.measureUserAgentSpecificMemory = measure;
      kit.windowApi.crossOriginIsolated = true;
      return {};
    });
    await isolated.clock.advance(320_000);
    expect(measure).toHaveBeenCalled();
    expect(isolated.summaries().at(-1)).toMatchObject({
      uaMem_mb: 300,
      uaMemPage_mb: 200,
      uaMemOther_mb: 100,
    });
    isolated.collector.stop();
  });

  it("a refused measurement only leaves the field out", async () => {
    const { clock, summaries, collector } = bootFull({}, (kit) => {
      kit.performanceApi.measureUserAgentSpecificMemory = async () => {
        throw new Error("SecurityError");
      };
      kit.windowApi.crossOriginIsolated = true;
      return {};
    });
    await clock.advance(120_000);
    expect(summaries().at(-1)).not.toHaveProperty("uaMem_mb");
    collector.stop();
  });
});

describe("network, energy and tab", () => {
  it("reports the connection and counts its changes and the online or offline flips", async () => {
    const connection = {
      effectiveType: "3g",
      rtt: 300,
      downlink: 1.4,
      saveData: true,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    };
    const { clock, windowTarget, summaries, collector } = bootFull(
      {},
      {
        navigator: { onLine: true, connection },
      },
    );
    windowTarget.dispatch("offline");
    windowTarget.dispatch("online");
    await clock.advance(20_000);
    expect(summaries()[0]).toMatchObject({
      net: "3g",
      rtt_ms: 300,
      down_mbps: 1.4,
      save: true,
      online: true,
      netChg_n: 2,
    });
    collector.stop();
    expect(connection.removeEventListener).toHaveBeenCalled();
  });

  it("reports the battery, and suspects power saver when timers are systematically late", async () => {
    const { clock, summaries, collector } = bootFull({}, (kit) => ({
      navigator: {
        onLine: true,
        getBattery: async () => ({ level: 0.42, charging: false }),
      },
      // Every 2 s tick fires a second late.
      setTimer: (run, ms) => kit.clock.setTimer(run, ms === 2_000 ? 3_000 : ms),
    }));
    await clock.advance(40_000);
    expect(summaries().at(-1)).toMatchObject({
      batt_pct: 42,
      chg: false,
      psaveSus: true,
    });
    collector.stop();
  });

  it("counts visible and hidden seconds, the times in the background and the freezes", async () => {
    const { clock, documentApi, documentTarget, summaries, collector } = bootFull();
    await clock.advance(5_000);
    documentApi.visibilityState = "hidden";
    documentTarget.dispatch("visibilitychange");
    documentTarget.dispatch("freeze");
    await clock.advance(10_000);
    documentApi.visibilityState = "visible";
    documentTarget.dispatch("visibilitychange");
    await clock.advance(5_000);
    expect(summaries()[0]).toMatchObject({
      vis_s: 10,
      hid_s: 10,
      bg_n: 1,
      frz_n: 1,
    });
    collector.stop();
  });
});

describe("DOM and grid", () => {
  it("walks the tree in slices and reports nodes, depth and the host grid rows", async () => {
    const make = (tagName: string, children: ElementLike[] = []): ElementLike => {
      const node: ElementLike = {
        tagName,
        firstElementChild: children[0] ?? null,
      };
      children.forEach((child, index) => {
        child.parentElement = node;
        child.nextElementSibling = children[index + 1] ?? null;
      });
      return node;
    };
    const root = make("HTML", [
      make("HEAD"),
      make("BODY", [make("DIV", [make("SPAN"), make("SPAN")]), make("P")]),
    ]);
    const { clock, summaries, collector } = bootFull({ gridRows: () => 180 }, (kit) => {
      kit.documentApi.documentElement = root;
      return {};
    });
    await clock.advance(20_000);
    expect(summaries()[0]).toMatchObject({
      dom_n: 7,
      domDepth: 4,
      gridRows: 180,
    });
    collector.stop();
  });

  it("a grid provider that fails or answers nonsense only drops the field", async () => {
    const { clock, summaries, collector } = bootFull({
      gridRows: () => {
        throw new Error("grid not mounted");
      },
    });
    await clock.advance(20_000);
    expect(summaries()[0]).toBeDefined();
    expect(summaries()[0]).not.toHaveProperty("gridRows");
    collector.stop();
    const nonsense = bootFull({ gridRows: () => Number.NaN });
    await nonsense.clock.advance(20_000);
    expect(nonsense.summaries()[0]).not.toHaveProperty("gridRows");
    nonsense.collector.stop();
  });
});

describe("errors", () => {
  it("counts what the taps report per window", async () => {
    const { clock, summaries, collector } = boot();
    collector.hooks.onError?.("js");
    collector.hooks.onError?.("js");
    collector.hooks.onError?.("rejection");
    collector.hooks.onError?.("resource");
    await clock.advance(60_000);
    expect(summaries()[0]).toMatchObject({ jsErr_n: 2, rej_n: 1 });
    collector.stop();
  });
});

describe("initial load line", () => {
  it("writes one structured line once, only after the page has loaded", async () => {
    const { clock, windowTarget, sink, collector } = boot({}, (kit) => {
      kit.documentApi.readyState = "loading";
      kit.performanceApi.entries["navigation"] = [
        { startTime: 0, responseStart: 100, loadEventEnd: 800 },
      ];
      kit.performanceApi.entries["resource"] = [
        {
          name: "https://cdn.example.com/a/app.js?token=secret",
          initiatorType: "script",
          duration: 700,
        },
      ];
      return {};
    });
    const loadLines = (): string[] =>
      sink.of("health").filter((line) => line.includes("phase=load"));
    await clock.advance(10_000);
    expect(loadLines()).toEqual([]);
    windowTarget.dispatch("load");
    await clock.advance(2_000);
    expect(loadLines()).toHaveLength(1);
    expect(loadLines()[0]).toContain("ttfb_ms=100 load_ms=800 jsN=1 jsMs=700");
    expect(loadLines()[0]).toContain("slowTop=/a/app.js:700");
    expect(sink.of("info").join(" ")).not.toMatch(/carga inicial/);
    expect(loadLines().join(" ")).not.toMatch(/secret|token|cdn\.example/);
    await clock.advance(120_000);
    expect(loadLines()).toHaveLength(1);
    collector.stop();
  });

  it("keeps only paths and the 3 slowest, so the line stays within the size limit", () => {
    const entries = Array.from({ length: 30 }, (_, index) => ({
      name: `https://cdn.example.com/assets/chunk-${index}.js?token=SECRET${index}`,
      initiatorType: "script",
      duration: 100 + index,
    }));
    const load = resourceLoad(entries);
    expect(load.jsN).toBe(30);
    expect(load.slowTop).toHaveLength(3);
    expect(load.slowTop?.[0]?.ms).toBe(129);
    const line = formatLoadLine(
      { ...navigationLoad({ responseStart: 200 }), ...load },
      collectPtBR.loadTiming,
    );
    expect(line).not.toMatch(/SECRET|token|cdn\.example/);
    expect(line.length).toBeLessThanOrEqual(300);
  });

  it("reads the navigation timing: TLS apart from TCP, and a cache hit when nothing was transferred", () => {
    expect(
      navigationLoad({
        startTime: 0,
        connectStart: 10,
        secureConnectionStart: 40,
        connectEnd: 70,
        responseStart: 200,
        transferSize: 0,
        decodedBodySize: 4096,
      }),
    ).toMatchObject({
      tcp_ms: 30,
      tls_ms: 30,
      ttfb_ms: 200,
      dec_kb: 4,
      cache_hit: true,
    });
  });
});

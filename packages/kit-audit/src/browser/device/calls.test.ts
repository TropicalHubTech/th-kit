import { describe, expect, it } from "bun:test";
import { vi } from "../../test-kit/vi.ts";
import { boot } from "./test-kit/harness.ts";
import { probePath } from "./probe.ts";
import type { CallTiming } from "./types.ts";

const call = (over: Partial<CallTiming> = {}): CallTiming => ({
  method: "GET",
  path: "/api/orders",
  url: "https://app.example.com/api/orders?page=2",
  status: 200,
  startedAt: 0,
  endedAt: 400,
  ...over,
});

describe("correlation per call", () => {
  it("splits the time: server from Server-Timing, device from the end of the download to the next painted frame", async () => {
    const { clock, env, observers, performanceApi, summaries, collector } = boot();
    collector.hooks.onCall?.(call({ startedAt: env.now() - 400, endedAt: env.now() }));
    observers.emit("resource", [
      {
        name: "https://app.example.com/api/orders?page=2",
        responseEnd: 380,
        serverTiming: [{ name: "total", duration: 120 }],
      },
    ]);
    clock.frame(16);
    clock.frame(16);
    await clock.advance(60_000);
    expect(summaries()[0]).toMatchObject({
      srv50_ms: 120,
      dev50_ms: 7,
      api95_ms: 400,
      api_n: 1,
    });
    // The marks and measures it creates are cleaned up.
    expect(performanceApi.cleared).toBeGreaterThan(0);
    collector.stop();
  });

  it("a call made with a relative address finds its timing, which the browser names in full", async () => {
    const { clock, env, observers, summaries, collector } = boot();
    const href = new URL("/api/orders?page=2", env.window?.location?.href).href;
    collector.hooks.onCall?.(call({ url: "/api/orders?page=2#top" }));
    observers.emit("resource", [
      { name: href, responseEnd: 380, serverTiming: [{ name: "total", duration: 120 }] },
    ]);
    clock.frame(16);
    clock.frame(16);
    await clock.advance(60_000);
    expect(summaries()[0]).toMatchObject({ srv50_ms: 120, api_n: 1 });
    collector.stop();
  });

  it("without Server-Timing the server time is first byte minus request start, less the RTT estimate", async () => {
    const { clock, observers, summaries, collector } = boot(
      {},
      {
        navigator: { onLine: true, connection: { rtt: 50 } },
      },
    );
    collector.hooks.onCall?.(call());
    observers.emit("resource", [
      {
        name: "https://app.example.com/api/orders?page=2",
        requestStart: 100,
        responseStart: 400,
        responseEnd: 450,
      },
    ]);
    clock.frame(16);
    clock.frame(16);
    await clock.advance(60_000);
    expect(summaries()[0]).toMatchObject({ srv50_ms: 250 });
    collector.stop();
  });

  it("a browser that hides the times (cross-origin without permission) keeps the total only", async () => {
    const { clock, observers, summaries, collector } = boot();
    collector.hooks.onCall?.(call());
    observers.emit("resource", [
      {
        name: "https://app.example.com/api/orders?page=2",
        requestStart: 0,
        responseStart: 0,
        responseEnd: 0,
      },
    ]);
    await clock.advance(60_000);
    const [summary] = summaries();
    expect(summary).toMatchObject({ api_n: 1, api95_ms: 400 });
    expect(summary).not.toHaveProperty("srv50_ms");
    expect(summary).not.toHaveProperty("dev50_ms");
    collector.stop();
  });

  it("a call whose entry never arrives still counts, with the total only", async () => {
    const { clock, summaries, collector } = boot();
    collector.hooks.onCall?.(call());
    await clock.advance(60_000);
    expect(summaries()[0]).toMatchObject({ api_n: 1 });
    expect(summaries()[0]).not.toHaveProperty("srv50_ms");
    collector.stop();
  });
});

describe("probe", () => {
  const answering = (kit: { clock: { time: number } }, ms: number, status = 200) =>
    vi.fn(async () => {
      kit.clock.time += ms;
      return { status, body: { cancel: async () => undefined } };
    });

  it("calls only a path of the own API: no host, no query, no body, no extra credential", async () => {
    let fetchSpy!: ReturnType<typeof answering>;
    const { clock, summaries, collector } = boot(
      { probe: { url: () => "/api/health?token=abc#x", intervalSecs: 30 } },
      (kit) => {
        fetchSpy = answering(kit, 95);
        return { fetch: fetchSpy as never };
      },
    );
    await clock.advance(60_000);
    expect(fetchSpy).toHaveBeenCalled();
    const [path, init] = fetchSpy.mock.calls[0] as unknown as [string, RequestInit];
    expect(path).toBe("/api/health");
    expect(init).toMatchObject({
      method: "GET",
      cache: "no-store",
      credentials: "same-origin",
    });
    expect(init).not.toHaveProperty("body");
    expect(init).not.toHaveProperty("headers");
    expect(summaries()[0]).toMatchObject({ probe_ms: 95 });
    collector.stop();
  });

  it("refuses anything that is not a path of the own origin", () => {
    expect(probePath("https://other.example.com/ping")).toBeUndefined();
    expect(probePath("//other.example.com/ping")).toBeUndefined();
    expect(probePath("ping")).toBeUndefined();
    expect(
      probePath(() => {
        throw new Error("no url yet");
      }),
    ).toBeUndefined();
    expect(probePath("/api/ping?x=1")).toBe("/api/ping");
  });

  it("never calls while hidden, offline or busy, and does not count a server error", async () => {
    let fetchSpy!: ReturnType<typeof answering>;
    const { clock, documentApi, env, collector, summaries } = boot(
      { probe: { url: "/api/ping", intervalSecs: 10 } },
      (kit) => {
        fetchSpy = answering(kit, 50, 503);
        return { fetch: fetchSpy as never };
      },
    );
    documentApi.visibilityState = "hidden";
    await clock.advance(60_000);
    expect(fetchSpy).not.toHaveBeenCalled();
    documentApi.visibilityState = "visible";
    env.navigator!.onLine = false;
    await clock.advance(60_000);
    expect(fetchSpy).not.toHaveBeenCalled();
    env.navigator!.onLine = true;
    await clock.advance(60_000);
    expect(fetchSpy).toHaveBeenCalled();
    expect(summaries().at(-1)).not.toHaveProperty("probe_ms");
    collector.stop();
  });

  it("its path is ignored by the captures, so the probe never becomes an api call", () => {
    const { collector } = boot(
      { probe: { url: "/api/ping" } },
      { fetch: (async () => ({ status: 200 })) as never },
    );
    expect(collector.hooks.ignoreUrl?.("https://app.example.com/api/ping?x=1")).toBe(true);
    expect(collector.hooks.ignoreUrl?.("https://app.example.com/api/orders")).toBe(false);
    collector.stop();
  });

  it("stops while the own cost is over budget", async () => {
    let fetchSpy!: ReturnType<typeof answering>;
    let tick = 0;
    const { clock, observers, collector } = boot(
      {
        probe: { url: "/api/ping", intervalSecs: 5 },
        selfBudgetMs: 5,
        summaryIntervalSecs: 600,
      },
      (kit) => {
        fetchSpy = answering(kit, 10);
        return { fetch: fetchSpy as never, perfNow: () => (tick += 10) };
      },
    );
    observers.emit("longtask", [{ duration: 10 }]); // one guarded callback: 10 ms of own cost
    await clock.advance(60_000);
    expect(fetchSpy).not.toHaveBeenCalled();
    collector.stop();
  });
});

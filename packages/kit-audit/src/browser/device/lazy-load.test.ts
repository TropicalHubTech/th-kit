import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import { vi } from "../../test-kit/vi.ts";
import type { AuditBatch, AuditTransport } from "../../core/index.ts";
import type { DeviceCollectorArgs } from "./collector.ts";
import type { CollectorLoader } from "./lazy.ts";

// Counts how many times the collector is asked for. The stand-in changes nothing else, since it stays for the other files.
const evaluated = { count: 0 };
const { startLazyDeviceCollector } = { ...(await import("./lazy.ts")) };
const counted: CollectorLoader = () => {
  evaluated.count += 1;
  return import("./collector.ts");
};
void mock.module("./lazy.ts", () => ({
  startLazyDeviceCollector: (args: DeviceCollectorArgs, loader: CollectorLoader = counted) =>
    startLazyDeviceCollector(args, loader),
}));
const { startBrowserAudit } = await import("../browser-audit.ts");

const sent: AuditBatch[] = [];
const transport: AuditTransport = {
  send: async (batch) => {
    sent.push(structuredClone(batch));
    return { ok: true };
  },
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
  sent.length = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({ status: 200 }) as Response),
  );
  vi.stubGlobal("innerWidth", 1366);
  vi.stubGlobal("innerHeight", 650);
  vi.stubGlobal("navigator", { userAgent: "Chrome/141 Linux" });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const kinds = () => sent.flatMap((batch) => batch.events.map((e) => e.kind));

describe("device collector on demand", () => {
  it("importing the package never brings the collector module along", () => {
    const entry = JSON.stringify(new URL("../index.ts", import.meta.url).pathname);
    const script = `
      const loaded = () => Object.keys(require.cache).some((path) => path.endsWith("/device/collector.ts"));
      await import(${entry});
      const before = loaded();
      await import(${entry.replace("index.ts", "device/collector.ts")});
      console.log(before, loaded());`;
    const run = Bun.spawnSync([process.execPath, "-e", script]);
    expect(run.stdout.toString().trim()).toBe("false true");
  });

  it("without the `device` option the collector module is never loaded", async () => {
    const audit = startBrowserAudit({
      userId: () => "u",
      version: "v",
      transport,
      sessionId: "s",
    });
    await vi.advanceTimersByTimeAsync(120_000);
    await vi.dynamicImportSettled();
    audit.stop();
    expect(evaluated.count).toBe(0);
  });

  it("with `device: { enabled: false }` the module is not loaded either", async () => {
    const audit = startBrowserAudit({
      userId: () => "u",
      version: "v",
      transport,
      sessionId: "s",
      device: { enabled: false, allGroups: true },
    });
    await vi.dynamicImportSettled();
    audit.stop();
    expect(evaluated.count).toBe(0);
  });

  it("a revocation right after start (chunk still loading) collects and writes nothing", async () => {
    const audit = startBrowserAudit({
      userId: () => "u",
      version: "v",
      transport,
      sessionId: "s",
      device: { groups: { health: true, errors: true } },
    });
    audit.device.setConsent(false);
    await vi.dynamicImportSettled();
    expect(evaluated.count).toBe(1);
    await vi.advanceTimersByTimeAsync(300_000);
    audit.stop();
    expect(kinds()).toContain("open"); // the audit itself kept working
    expect(kinds().some((k) => ["device", "health", "bench"].includes(k))).toBe(false);
  });

  it("consent given back after the revocation starts the collection from then on", async () => {
    const audit = startBrowserAudit({
      userId: () => "u",
      version: "v",
      transport,
      sessionId: "s",
      device: { groups: { health: true, errors: true } },
    });
    audit.device.setConsent(false);
    await vi.dynamicImportSettled();
    audit.device.setConsent(true);
    await vi.advanceTimersByTimeAsync(61_000);
    audit.stop();
    expect(kinds()).toContain("device");
  });

  it("stop() before the chunk arrives writes nothing and leaves no timer behind", async () => {
    const audit = startBrowserAudit({
      userId: () => "u",
      version: "v",
      transport,
      sessionId: "s",
      device: { groups: { health: true, errors: true } },
    });
    audit.stop();
    await vi.dynamicImportSettled();
    await vi.advanceTimersByTimeAsync(300_000);
    expect(kinds().some((k) => ["device", "health", "bench"].includes(k))).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });
});

import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { vi } from "../test-kit/vi.ts";
import type { AuditBatch, AuditTransport } from "../core/index.ts";
import { recordAudit } from "../core/index.ts";
import { startBrowserAudit } from "./browser-audit.ts";

let sent: AuditBatch[];
let transport: AuditTransport;
let apiFetch: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
  sent = [];
  transport = {
    send: async (batch) => {
      sent.push(structuredClone(batch));
      return { ok: true };
    },
  };
  apiFetch = vi.fn(async () => ({ status: 200 }) as Response);
  vi.stubGlobal("fetch", apiFetch);
  vi.stubGlobal("innerWidth", 1366);
  vi.stubGlobal("innerHeight", 650);
  vi.stubGlobal("navigator", { userAgent: "Chrome/141 Linux" });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("startBrowserAudit", () => {
  it("a session left out by sampleRate installs nothing and records nothing, but span still runs", async () => {
    const before = globalThis.fetch;
    const audit = startBrowserAudit({
      userId: () => "u1",
      version: "1.0.0",
      transport,
      sessionId: "sess-test01",
      sampleRate: 0,
    });
    expect(globalThis.fetch).toBe(before);
    expect(audit.span("work", () => 3)).toBe(3);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(sent).toEqual([]);
    audit.stop();
  });

  it("measures a span and sends its lines with the session", async () => {
    const audit = startBrowserAudit({
      userId: () => "u1",
      version: "1.0.0",
      transport,
      sessionId: "sess-test01",
    });
    audit.span("save", () => undefined);
    await vi.advanceTimersByTimeAsync(12_000);
    const texts = sent.flatMap((batch) => batch.events.map((e) => e.text));
    expect(texts).toContain("início: save");
    expect(texts).toContain("fim: save (0 ms)");
    audit.stop();
  });

  it("records the opening after the first frame with the real opening time", async () => {
    const audit = startBrowserAudit({
      userId: () => "u1",
      version: "1.0.0",
      transport,
      subject: "deal 9",
      sessionId: "sess-test01",
    });
    vi.setSystemTime(1_000_500);
    await vi.advanceTimersByTimeAsync(12_000);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      schemaVersion: 1,
      source: "browser",
      sessionId: "sess-test01",
      openedAt: 1_000_000,
      screen: "1366x650",
      userId: "u1",
    });
    expect(sent[0]!.events[0]).toMatchObject({
      kind: "open",
      at: 1_000_000,
      text: "abriu a tela · deal 9 · janela 1366x650 · Chrome 141 · Linux",
    });
    audit.stop();
  });

  it("records writes and failures of fetch but never the audit endpoint itself", async () => {
    const audit = startBrowserAudit({
      userId: () => "u",
      version: "v",
      transport,
      ignoreUrl: (url) => url.includes("/audit"),
    });
    await fetch("/api/items", { method: "POST", body: '{"name":"x"}' });
    await fetch("/api/audit", { method: "POST", body: "{}" });
    await fetch("/api/read");
    apiFetch.mockResolvedValueOnce({ status: 500 } as Response);
    await fetch("/api/items/1", { method: "PATCH", body: '{"a":1}' });
    await audit.recorder.flush();
    const texts = sent[0]!.events.map((event) => event.text);
    expect(texts).toContain("POST /api/items → 200 (0 ms) · campos: name");
    expect(texts).toContain("PATCH /api/items/1 → 500 (0 ms) · campos: a");
    expect(texts.some((text) => text.includes("/audit"))).toBe(false);
    expect(texts.some((text) => text.includes("/api/read"))).toBe(false);
    audit.stop();
  });

  it("connects the shared bus so other code can record through recordAudit", async () => {
    const audit = startBrowserAudit({
      userId: () => "u",
      version: "v",
      transport,
    });
    recordAudit("warn", "from the app");
    await audit.recorder.flush();
    expect(sent[0]!.events.map((event) => event.text)).toContain("from the app");
    audit.stop();
  });

  it("adds correlation headers only when asked, and the session id goes with them", async () => {
    const audit = startBrowserAudit({
      userId: () => "u",
      version: "v",
      transport,
      sessionId: "sess-corr01",
      correlation: { isOwnUrl: () => true, createRequestId: () => "r1" },
    });
    await fetch("/api/x", { method: "DELETE" });
    const init = apiFetch.mock.calls[0]![1] as RequestInit;
    expect(new Headers(init.headers).get("X-Audit-Session")).toBe("sess-corr01");
    await audit.recorder.flush();
    expect(sent[0]!.events.at(-1)!.text).toMatch(/· req r1$/);
    audit.stop();
  });

  it("can leave captures out", async () => {
    const audit = startBrowserAudit({
      userId: () => "u",
      version: "v",
      transport,
      captures: { fetch: false, xhr: false, navigation: false },
    });
    expect<unknown>(globalThis.fetch).toBe(apiFetch);
    audit.stop();
  });

  it("stops once: delivers what is left, restores fetch and stops recording", async () => {
    const beacon = vi.fn(() => true);
    const audit = startBrowserAudit({
      userId: () => "u",
      version: "v",
      transport: { ...transport, beacon },
    });
    expect(globalThis.fetch).not.toBe(apiFetch);
    audit.record("info", "last words");
    audit.stop();
    audit.stop();
    expect(beacon).toHaveBeenCalledTimes(1);
    expect<unknown>(globalThis.fetch).toBe(apiFetch);
    expect(audit.recorder.stopped).toBe(true);
    audit.record("info", "after stop");
    expect(audit.recorder.buffered).toBe(0);
  });

  it("uses requestAnimationFrame for the opening when the tab is visible", async () => {
    const raf = vi.fn((run: () => void) => {
      run();
      return 7;
    });
    const caf = vi.fn();
    vi.stubGlobal("requestAnimationFrame", raf);
    vi.stubGlobal("cancelAnimationFrame", caf);
    vi.stubGlobal("document", {
      visibilityState: "visible",
      addEventListener() {},
      removeEventListener() {},
    });
    const audit = startBrowserAudit({
      userId: () => "u",
      version: "v",
      transport,
      readUiScale: () => 2,
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(raf).toHaveBeenCalledTimes(1);
    audit.stop();
    expect(caf).toHaveBeenCalledWith(7);
    await audit.recorder.flush();
  });

  it("goes straight to the timer when the tab is hidden", async () => {
    const raf = vi.fn();
    vi.stubGlobal("requestAnimationFrame", raf);
    vi.stubGlobal("document", {
      visibilityState: "hidden",
      addEventListener() {},
      removeEventListener() {},
    });
    const audit = startBrowserAudit({
      userId: () => "u",
      version: "v",
      transport,
    });
    expect(raf).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(0);
    expect(audit.recorder.buffered).toBe(1);
    audit.stop();
  });
});

describe("startBrowserAudit with `device`", () => {
  const texts = () =>
    sent.flatMap((batch) => batch.events.map((e) => ({ kind: e.kind, text: e.text })));

  it("without the option nothing of the device module runs: same lines, same fetch", async () => {
    const before = globalThis.fetch;
    const audit = startBrowserAudit({
      userId: () => "u",
      version: "v",
      transport,
      sessionId: "s",
    });
    expect(globalThis.fetch).not.toBe(before); // only the capture patched it
    await vi.advanceTimersByTimeAsync(120_000);
    audit.stop();
    expect(texts().some((line) => ["device", "bench", "health"].includes(line.kind))).toBe(false);
  });

  it("the probe never becomes an `api` line, even when the server answers with an error", async () => {
    apiFetch.mockResolvedValue({ status: 500 } as Response);
    const audit = startBrowserAudit({
      userId: () => "u",
      version: "v",
      transport,
      sessionId: "s",
      device: {
        groups: { health: true, probe: true },
        probe: { url: "/api/ping?secret=1", intervalSecs: 5 },
      },
    });
    await vi.dynamicImportSettled(); // the collector loads on demand
    await vi.advanceTimersByTimeAsync(40_000);
    expect(apiFetch).toHaveBeenCalled();
    expect(apiFetch.mock.calls[0]![0]).toBe("/api/ping");
    audit.stop();
    expect(texts().some((line) => /\/api\/ping|secret/.test(line.text))).toBe(false);
  });

  it("a session left out by `sampleRate` collects nothing even with every group on", async () => {
    const audit = startBrowserAudit({
      userId: () => "u",
      version: "v",
      transport,
      sampleRate: 0,
      device: { allGroups: true, probe: { url: "/api/ping" } },
    });
    await vi.advanceTimersByTimeAsync(120_000);
    expect(apiFetch).not.toHaveBeenCalled();
    audit.device.recordFull(5);
    audit.stop();
    expect(sent).toEqual([]);
  });

  it("writes the minute summary and the record of what is collected, and stops with the audit", async () => {
    const audit = startBrowserAudit({
      userId: () => "u",
      version: "v",
      transport,
      sessionId: "s",
      device: { groups: { health: true, errors: true } },
    });
    await vi.dynamicImportSettled(); // the collector loads on demand
    await vi.advanceTimersByTimeAsync(61_000);
    audit.stop();
    const lines = texts();
    expect(lines.find((line) => line.kind === "device")!.text).toContain(
      "coleta=saude,erros consent=none",
    );
    expect(lines.filter((line) => line.kind === "health")).toHaveLength(1);
    const afterStop = lines.length;
    await vi.advanceTimersByTimeAsync(300_000);
    expect(texts()).toHaveLength(afterStop);
  });
});

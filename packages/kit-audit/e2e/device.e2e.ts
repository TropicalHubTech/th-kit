/**
 * Real-browser proof of the device module (Chrome through playwright-core):
 * a session with the groups on writes the `device`, `bench` and `health`
 * lines with the expected fields, the probe reaches the server without ever
 * becoming an `api` line, and no secret (typed value, query) is written.
 */
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdtempSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium, type Browser } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { waitAbove } from "./wait.ts";

type Batch = {
  sessionId: string;
  events: Array<{ n: number; kind: string; text: string }>;
};

let server: Server;
let browsers: Browser[] = [];
let baseUrl: string;
let bundle = "";
const received: Record<string, Batch[]> = {};
let probeHits = 0;

beforeAll(async () => {
  const outdir = mkdtempSync(join(tmpdir(), "th-audit-e2e-device-"));
  execFileSync("bun", [
    "build",
    resolve(new URL("../dist/browser/index.js", import.meta.url).pathname),
    "--target=browser",
    "--format=esm",
    `--outfile=${join(outdir, "bundle.js")}`,
  ]);
  bundle = readFileSync(join(outdir, "bundle.js"), "utf8");
  server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    if (url.pathname === "/") {
      response.setHeader("content-type", "text/html");
      response.end(
        `<!doctype html><title>t</title><button id="save" data-testid="save-btn">Salvar</button><input id="name" data-testid="name-input"><script type="module">import * as api from "/bundle.js"; window.AuditBrowser = api</script>`,
      );
    } else if (url.pathname === "/bundle.js") {
      response.setHeader("content-type", "text/javascript");
      response.end(bundle);
    } else if (url.pathname === "/audit" && request.method === "POST") {
      const slot = url.searchParams.get("slot") ?? "0";
      let body = "";
      request.on("data", (chunk) => (body += chunk));
      request.on("end", () => {
        (received[slot] ??= []).push(JSON.parse(body) as Batch);
        response.setHeader("content-type", "application/json");
        response.end('{"ok":true}');
      });
    } else if (url.pathname === "/api/ping") {
      probeHits += 1;
      response.setHeader("content-type", "application/json");
      response.end("{}");
    } else if (url.pathname === "/api/items") {
      response.setHeader("content-type", "application/json");
      response.end("{}");
    } else {
      response.statusCode = 404;
      response.end();
    }
  });
  await new Promise<void>((done) => server.listen(0, done));
  baseUrl = `http://localhost:${(server.address() as AddressInfo).port}`;
  browsers = await Promise.all(
    [0, 1, 2].map(() =>
      chromium.launch({
        channel: "chrome",
        headless: true,
        args: [
          "--disable-background-timer-throttling",
          "--disable-backgrounding-occluded-windows",
          "--disable-renderer-backgrounding",
        ],
      }),
    ),
  );
});

afterAll(async () => {
  await Promise.all(browsers.map((browser) => browser.close()));
  server?.close();
});

function pairs(text: string): Record<string, string> {
  return Object.fromEntries(
    [...text.matchAll(/(\w+)=(\S+)/g)].map((match) => [match[1]!, match[2]!]),
  );
}

describe("device module in a real browser", () => {
  it("writes disp, bench and saude lines with the expected fields and no secret", async () => {
    const page = await browsers[0]!.newPage();
    await page.goto(baseUrl);
    await page.waitForFunction(() => "AuditBrowser" in window);
    await page.evaluate((origin: string) => {
      const api = (
        window as never as {
          AuditBrowser: {
            startBrowserAudit: (options: unknown) => unknown;
            createHttpTransport: (options: unknown) => unknown;
          };
        }
      ).AuditBrowser;
      (window as never as { audit: unknown }).audit = api.startBrowserAudit({
        userId: () => "42",
        version: "1.0.0",
        transport: api.createHttpTransport({ url: `${origin}/audit?slot=1` }),
        ignoreUrl: (url: string) => url.includes("/audit"),
        device: {
          allGroups: true,
          consent: () => true,
          summaryIntervalSecs: 5,
          gridRows: () => 120,
          probe: { url: "/api/ping?token=abc", intervalSecs: 5 },
        },
      });
    }, baseUrl);

    await page.click("#save");
    await page.fill("#name", "hunter2-typed-secret");
    await page.evaluate(() => fetch("/api/items?token=abc"));
    await page.waitForTimeout(20_000);
    await page.close(); // pagehide: the minute in progress is written and delivered

    await waitAbove(() => received["1"]?.length ?? 0, 0);
    const own = received["1"] ?? [];
    const events = own.flatMap((batch) => batch.events);
    const device = events.find((event) => event.kind === "device")!;
    const bench = events.find((event) => event.kind === "bench")!;
    const healthLines = events.filter((event) => event.kind === "health");
    const loadLines = healthLines.filter((event) => event.text.includes(" phase=load"));
    const health = healthLines.filter((event) => !event.text.includes(" phase=load"));

    const profile = pairs(device.text);
    expect(device.text).toMatch(/^perfil do dispositivo /);
    expect(Number(profile["cpu"])).toBeGreaterThan(0);
    // `all` stands for every group that `allGroups` turns on; the probe is listed apart.
    expect(profile["coleta"]).toBe("all,sonda");
    expect(profile["consent"]).toBe("on");
    expect(profile["br"]).toBe("Chrome");
    expect(profile["devClass"]).toMatch(/^[ABCD]$/);

    expect(bench.text).toMatch(/^teste de velocidade do processador /);
    const benchPairs = pairs(bench.text);
    expect(benchPairs["worker"]).toBe("1");
    expect(Number(benchPairs["idx"])).toBeGreaterThan(0);
    if (process.env["E2E_SHOW"])
      appendFileSync(process.env["E2E_SHOW"], `${device.text}\n${bench.text}\n`);

    // The initial load is its own `health` line, never a minute window.
    expect(loadLines.length).toBeLessThanOrEqual(1);
    for (const line of loadLines) {
      expect(Number(pairs(line.text)["ttfb_ms"])).toBeGreaterThanOrEqual(0);
    }

    expect(health.length).toBeGreaterThanOrEqual(1);
    const summaries = health.map((event) => pairs(event.text));
    for (const summary of summaries) {
      expect(summary["secs"]).toBeDefined();
      expect(summary["rec"]).toBe("base");
      expect(summary["appV"]).toBe("1.0.0");
    }
    expect(summaries.some((summary) => summary["lt_n"] !== undefined)).toBe(true);
    expect(summaries.some((summary) => summary["gridRows"] === "120")).toBe(true);
    expect(summaries.some((summary) => summary["fps"] !== undefined)).toBe(true);
    expect(summaries.some((summary) => summary["probe_ms"] !== undefined)).toBe(true);
    if (process.env["E2E_SHOW"])
      appendFileSync(process.env["E2E_SHOW"], `${health.map((h) => h.text).join("\n")}\n`);

    // The probe reached the server, never as an `api` line, and nothing secret was written.
    expect(probeHits).toBeGreaterThan(0);
    expect(events.some((event) => event.text.includes("/api/ping"))).toBe(false);
    expect(JSON.stringify(own)).not.toMatch(/hunter2|typed-secret|token=abc|abc/);
    for (const event of events.filter((e) => ["device", "bench", "health"].includes(e.kind))) {
      expect(event.text.length).toBeLessThanOrEqual(320);
    }
  });

  it("on-demand recording writes `rec=full` windows with the cost of the collector itself", async () => {
    const batchesBefore = received["2"]?.length ?? 0;
    const page = await browsers[1]!.newPage();
    await page.goto(baseUrl);
    await page.waitForFunction(() => "AuditBrowser" in window);
    await page.evaluate((origin: string) => {
      const api = (
        window as never as {
          AuditBrowser: {
            startBrowserAudit: (options: unknown) => {
              device: { recordFull: (m: number) => void };
            };
            createHttpTransport: (options: unknown) => unknown;
          };
        }
      ).AuditBrowser;
      const audit = api.startBrowserAudit({
        userId: () => "43",
        version: "1.0.0",
        transport: api.createHttpTransport({ url: `${origin}/audit?slot=2` }),
        ignoreUrl: (url: string) => url.includes("/audit"),
        device: {
          groups: {
            health: true,
            longTasks: true,
            responsiveness: true,
            fluidity: true,
            memory: true,
            dom: true,
          },
        },
      });
      audit.device.recordFull(2);
    }, baseUrl);
    await page.click("#save");
    await page.waitForTimeout(22_000);
    await page.close();
    await waitAbove(() => received["2"]?.length ?? 0, batchesBefore);
    const full = (received["2"] ?? [])
      .slice(batchesBefore)
      .flatMap((batch) => batch.events)
      .filter((event) => event.kind === "health")
      .map((event) => pairs(event.text))
      .filter((summary) => summary["rec"] === "full");
    expect(full.length).toBeGreaterThanOrEqual(1);
    expect(full[0]!["recUntil_s"]).toBe("120");
    expect(full[0]!["heapAvg_mb"]).toBeDefined();
    expect(full[0]!["dom_n"]).toBeDefined();
    const own = Number(full[0]!["self_ms"] ?? 0);
    expect(own).toBeLessThan(50);
    if (process.env["E2E_SHOW"]) {
      appendFileSync(process.env["E2E_SHOW"], `FULL self_ms=${own}\n${JSON.stringify(full[0])}\n`);
    }
  });

  it("the explicit opt-in groups run without error: CPU pressure shows up or is named in `na`", async () => {
    const batchesBefore = received["3"]?.length ?? 0;
    const page = await browsers[2]!.newPage();
    await page.goto(baseUrl);
    await page.waitForFunction(() => "AuditBrowser" in window);
    await page.evaluate((origin: string) => {
      const api = (
        window as never as {
          AuditBrowser: {
            startBrowserAudit: (options: unknown) => unknown;
            createHttpTransport: (options: unknown) => unknown;
          };
        }
      ).AuditBrowser;
      api.startBrowserAudit({
        userId: () => "44",
        version: "1.0.0",
        transport: api.createHttpTransport({ url: `${origin}/audit?slot=3` }),
        ignoreUrl: (url: string) => url.includes("/audit"),
        device: {
          groups: { health: true, cpuPressure: true, reports: true },
        },
      });
    }, baseUrl);
    await page.waitForTimeout(6_500);
    const hasPressureApi = await page.evaluate(() => "PressureObserver" in window);
    await page.close();
    await waitAbove(() => received["3"]?.length ?? 0, batchesBefore);
    const events = (received["3"] ?? []).slice(batchesBefore).flatMap((batch) => batch.events);
    const device = pairs(events.find((event) => event.kind === "device")!.text);
    expect(device["coleta"]).toBe("saude,cpuPress,reports");
    const health = events
      .filter((event) => event.kind === "health")
      .map((event) => pairs(event.text));
    const na = (device["na"] ?? "").split(",");
    // The reports API is Chromium's; the pressure API depends on the platform.
    expect(na).not.toContain("reports");
    expect(na.includes("cpuPressure")).toBe(!hasPressureApi);
    if (hasPressureApi) {
      expect(
        health.some((summary) =>
          ["nominal", "fair", "serious", "critical"].includes(summary["cpuPress"] ?? ""),
        ),
      ).toBe(true);
    }
    if (process.env["E2E_SHOW"]) {
      appendFileSync(
        process.env["E2E_SHOW"],
        `PRESSURE health=${JSON.stringify(health.map((h) => [h["cpuPress"], h["cpuPressSer_pct"]]))} api=${hasPressureApi} na=${device["na"] ?? ""}\n`,
      );
    }
  });
});

/**
 * Cross-check against Google's `web-vitals` (attribution build) in a real
 * Chrome, on the same page: our LCP, CLS and INP (written by the `vitals` and
 * `responsiveness` groups) must agree with `onLCP`, `onCLS` and `onINP`.
 * `web-vitals` is a test-only dev dependency; the library itself has none.
 *
 * Tolerances (the two read the same browser entries, so only rounding and the
 * quantization of Event Timing can differ):
 * - LCP: 2 ms (we round to whole ms).
 * - CLS: 0.002 (we write thousandths, rounded).
 * - INP: 8 ms (Event Timing durations come in steps of 8 ms). Our value is the
 *   slowest interaction of the window; `web-vitals` reports the 98th
 *   percentile, which is the slowest one while there are fewer than 50.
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

const TOLERANCE = { lcpMs: 2, cls: 0.002, inpMs: 8 };

type Batch = {
  events: Array<{ n: number; kind: string; text: string }>;
};

let server: Server;
let browser: Browser;
let baseUrl: string;
let bundle = "";
const webVitals = readFileSync(
  resolve(
    new URL("../node_modules/web-vitals/dist/web-vitals.attribution.js", import.meta.url).pathname,
  ),
  "utf8",
);
const received: Batch[] = [];

const PAGE = `<!doctype html><title>t</title>
<style>body{margin:0;font:16px sans-serif}#hero{font-size:48px;padding:40px}</style>
<div id="top"></div>
<p id="hero">Titulo grande da pagina</p>
<button id="slow" data-testid="slow-btn">Lenta</button>
<button id="slower" data-testid="slower-btn">Mais lenta</button>
<script type="module">
import * as api from "/bundle.js"
import { onLCP, onCLS, onINP } from "/web-vitals.js"
window.AuditBrowser = api
window.__vitals = {}
for (const [name, observe] of [['lcp', onLCP], ['cls', onCLS], ['inp', onINP]]) {
  observe((metric) => { window.__vitals[name] = metric.value }, { reportAllChanges: true })
}
const busy = (ms) => { const start = performance.now(); while (performance.now() - start < ms); }
document.getElementById('slow').addEventListener('click', () => busy(150))
document.getElementById('slower').addEventListener('click', () => busy(320))
// A bigger element arrives late: a later LCP candidate.
setTimeout(() => {
  const late = document.createElement('p')
  late.style.cssText = 'font-size:80px;padding:60px'
  late.textContent = 'Conteudo maior que chega depois'
  document.body.appendChild(late)
}, 700)
// Two layout shifts without user input.
setTimeout(() => {
  const banner = document.createElement('div')
  banner.style.cssText = 'height:120px'
  banner.textContent = 'aviso'
  document.getElementById('top').appendChild(banner)
}, 1500)
setTimeout(() => {
  const banner = document.createElement('div')
  banner.style.cssText = 'height:60px'
  banner.textContent = 'outro aviso'
  document.getElementById('top').appendChild(banner)
}, 2500)
</script>`;

beforeAll(async () => {
  const outdir = mkdtempSync(join(tmpdir(), "th-audit-e2e-vitals-"));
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
      response.end(PAGE);
    } else if (url.pathname === "/bundle.js") {
      response.setHeader("content-type", "text/javascript");
      response.end(bundle);
    } else if (url.pathname === "/web-vitals.js") {
      response.setHeader("content-type", "text/javascript");
      response.end(webVitals);
    } else if (url.pathname === "/audit" && request.method === "POST") {
      let body = "";
      request.on("data", (chunk) => (body += chunk));
      request.on("end", () => {
        received.push(JSON.parse(body) as Batch);
        response.setHeader("content-type", "application/json");
        response.end('{"ok":true}');
      });
    } else {
      response.statusCode = 404;
      response.end();
    }
  });
  await new Promise<void>((done) => server.listen(0, done));
  baseUrl = `http://localhost:${(server.address() as AddressInfo).port}`;
  browser = await chromium.launch({ channel: "chrome", headless: true });
});

afterAll(async () => {
  await browser?.close();
  server?.close();
});

function pairs(text: string): Record<string, string> {
  return Object.fromEntries(
    [...text.matchAll(/(\w+)=(\S+)/g)].map((match) => [match[1]!, match[2]!]),
  );
}

describe("vitals against web-vitals (Google) in a real Chrome", () => {
  it("agrees on LCP, CLS and INP within the documented tolerance", async () => {
    const page = await browser.newPage();
    await page.goto(baseUrl);
    await page.waitForFunction(() => "AuditBrowser" in window);
    await page.evaluate((origin: string) => {
      const api = (
        window as never as {
          AuditBrowser: {
            startBrowserAudit: (options: unknown) => {
              device: { recordFull: (minutes: number) => void };
            };
            createHttpTransport: (options: unknown) => unknown;
          };
        }
      ).AuditBrowser;
      const audit = api.startBrowserAudit({
        userId: () => "1",
        version: "1.0.0",
        transport: api.createHttpTransport({ url: `${origin}/audit` }),
        ignoreUrl: (url: string) => url.includes("/audit"),
        device: {
          groups: { health: true, vitals: true, responsiveness: true },
          consent: () => true,
        },
      });
      // `rec=full` writes the web vitals fields, which the base mode leaves out.
      audit.device.recordFull(2);
    }, baseUrl);

    // Let the late element and both layout shifts happen before any input.
    await page.waitForTimeout(3_500);
    await page.click("#slow");
    await page.waitForTimeout(400);
    await page.click("#slower");
    await page.waitForTimeout(1_500);
    const google = await page.evaluate(
      () => (window as never as { __vitals: Record<string, number> }).__vitals,
    );
    await page.close(); // pagehide writes the window in progress

    await waitAbove(() => received.length, 0);
    const summaries = received
      .flatMap((batch) => batch.events)
      .filter((event) => event.kind === "health")
      .filter((event) => !event.text.includes(" phase=load"))
      .map((event) => pairs(event.text));
    const last = (key: string): number | undefined => {
      const values = summaries
        .map((summary) => summary[key])
        .filter((value) => value !== undefined)
        .map(Number);
      return values.length > 0 ? values[values.length - 1] : undefined;
    };
    const slowest = Math.max(...summaries.map((summary) => Number(summary["worstEv_ms"] ?? 0)));
    const ours = {
      lcpMs: last("lcp_ms"),
      cls: (last("cls_milli") ?? Number.NaN) / 1000,
      inpMs: slowest,
    };
    if (process.env["E2E_SHOW"]) {
      appendFileSync(process.env["E2E_SHOW"], `VITALS ${JSON.stringify({ google, ours })}\n`);
    }

    // The page really produced something to compare.
    expect(google["lcp"]).toBeGreaterThan(700);
    expect(google["cls"]).toBeGreaterThan(0.01);
    expect(google["inp"]).toBeGreaterThanOrEqual(150);

    expect(Math.abs((ours.lcpMs ?? Number.NaN) - (google["lcp"] ?? 0))).toBeLessThanOrEqual(
      TOLERANCE.lcpMs,
    );
    expect(Math.abs(ours.cls - (google["cls"] ?? 0))).toBeLessThanOrEqual(TOLERANCE.cls);
    expect(Math.abs(ours.inpMs - (google["inp"] ?? 0))).toBeLessThanOrEqual(TOLERANCE.inpMs);
  });
});

/**
 * Real-browser proof (Chrome through playwright-core): clicks, errors,
 * patched fetch, history navigation and delivery on page close, against a
 * tiny local server that stands in for the destination.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium, type Browser } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { waitAbove } from "./wait.ts";

type Batch = {
  sessionId: string;
  schemaVersion: number;
  source: string;
  events: Array<{ n: number; kind: string; text: string }>;
};

type PageApi = {
  startBrowserAudit: (options: unknown) => unknown;
  createHttpTransport: (options: unknown) => unknown;
};

let server: Server;
let browser: Browser;
let baseUrl: string;
let bundle = "";
const received: Batch[] = [];
let beaconContentType = "";

beforeAll(async () => {
  // Bundle the built package into one ES module the page imports.
  const outdir = mkdtempSync(join(tmpdir(), "th-audit-e2e-"));
  const entry = resolve(new URL("../dist/browser/index.js", import.meta.url).pathname);
  execFileSync("bun", [
    "build",
    entry,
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
        `<!doctype html><title>t</title><button id="save" data-testid="save-btn">Salvar</button><input id="name"><script type="module">import * as api from "/bundle.js"; window.AuditBrowser = api</script>`,
      );
    } else if (url.pathname === "/bundle.js") {
      response.setHeader("content-type", "text/javascript");
      response.end(bundle);
    } else if (url.pathname === "/audit" && request.method === "POST") {
      let body = "";
      request.on("data", (chunk) => (body += chunk));
      request.on("end", () => {
        beaconContentType = String(request.headers["content-type"]);
        received.push(JSON.parse(body) as Batch);
        response.setHeader("content-type", "application/json");
        response.end('{"ok":true}');
      });
    } else if (url.pathname === "/api/items") {
      response.setHeader("content-type", "application/json");
      response.statusCode = request.method === "GET" ? 200 : 201;
      response.end("{}");
    } else {
      response.statusCode = 404;
      response.end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, resolve));
  baseUrl = `http://localhost:${(server.address() as AddressInfo).port}`;
  browser = await chromium.launch({ channel: "chrome", headless: true });
});

afterAll(async () => {
  await browser?.close();
  server?.close();
});

describe("audit in a real browser", () => {
  it("records clicks, a write, an error and a navigation, and delivers them when the page closes", async () => {
    const page = await browser.newPage();
    await page.goto(baseUrl);
    await page.waitForFunction(() => "AuditBrowser" in window);
    await page.evaluate((origin: string) => {
      const api = (window as never as { AuditBrowser: PageApi }).AuditBrowser;
      (window as never as { audit: unknown }).audit = api.startBrowserAudit({
        userId: () => "42",
        version: "1.0.0",
        subject: "object 1",
        transport: api.createHttpTransport({ url: `${origin}/audit` }),
        ignoreUrl: (url: string) => url.includes("/audit"),
      });
    }, baseUrl);

    await page.click("#save");
    await page.evaluate(async () => {
      await fetch("/api/items", {
        method: "POST",
        body: JSON.stringify({ name: "Jane Doe", secret: "hunter2" }),
      });
      await fetch("/api/items"); // a successful read: not recorded
      history.pushState({}, "", "/next?token=abc");
      setTimeout(() => {
        throw new Error("boom in the page");
      }, 0);
    });
    await page.waitForTimeout(300);
    await page.close(); // pagehide: delivery through the beacon

    await waitAbove(() => received.length, 0);
    const events = received.flatMap((batch) => batch.events);
    const texts = events.map((event) => event.text);

    expect(received[0]).toMatchObject({ schemaVersion: 1, source: "browser" });
    expect(texts[0]).toContain("abriu a tela · object 1");
    expect(texts).toContain('clicou em "Salvar" [save-btn]');
    expect(
      texts.some((t) => /^POST \/api\/items → 201 \(\d+ ms\) · campos: name, secret$/.test(t)),
    ).toBe(true);
    expect(texts).toContain("navegou para /next");
    expect(
      texts.some((t) => t.startsWith("erro de JavaScript: Uncaught Error: boom in the page")),
    ).toBe(true);
    expect(texts.some((t) => t.includes("/audit"))).toBe(false);
    expect(texts.some((t) => t.includes("GET /api/items"))).toBe(false);
    // Never a value: not the body, not the query string.
    const everything = JSON.stringify(received);
    expect(everything).not.toMatch(/Jane Doe|hunter2|token=abc/);
    // Order numbers are strictly increasing per session.
    const numbers = events.map((event) => event.n);
    expect(numbers).toEqual([...numbers].sort((a, b) => a - b));
    expect(beaconContentType.toLowerCase()).toContain("text/plain");
  });
});

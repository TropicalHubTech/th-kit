// Draws the film of this folder. The page is a pure function of time, so any frame can be asked for at any moment.
//   node render.mjs stills <scene> [how many]   a few frames of one scene (its capture or its kind), in out/
//   node render.mjs stills 12.5,31              the frames at these seconds
//   node render.mjs times                       when each scene begins, for the music
//   node render.mjs all [from] [to]             every frame, in full/
// CHROME=<path> uses that browser instead of the one Playwright downloads; PAGES=<n> says how many pages draw at the same time (4).
import { createServer } from "node:http";
import { mkdirSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { chromium } from "playwright-core";

const root = import.meta.dirname;
const FPS = 60;
const PAGES = Number(process.env.PAGES ?? 4); // About one for each core.
const TYPES = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".json": "application/json",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".woff2": "font/woff2",
};

const server = createServer(async (request, response) => {
  const path = normalize(new URL(request.url, "http://film").pathname);
  try {
    const body = await readFile(join(root, path === "/" ? "index.html" : path));
    response.setHeader("content-type", TYPES[extname(path) || ".html"] ?? "");
    response.end(body);
  } catch {
    response.statusCode = 404;
    response.end();
  }
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));

const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
const open = async () => {
  const page = await browser.newPage();
  page.on("pageerror", (error) => console.error("page:", error.message));
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.waitForFunction("window.isReady", null, { timeout: 20_000 });
  return page;
};
const shoot = async (page, frame, quality, file) =>
  writeFileSync(file, Buffer.from(await page.evaluate(([at, q]) => seek(at, q), [frame, quality]), "base64"));

const first = await open();
const scenes = await first.evaluate("scenes");
const total = await first.evaluate("total");
const [mode, a, b] = process.argv.slice(2);

if (mode === "times") {
  console.log(JSON.stringify({ total: total / FPS, scenes }));
} else if (mode === "stills") {
  mkdirSync("out", { recursive: true });
  let seconds;
  if (/^\d/.test(a)) seconds = a.split(",").map(Number);
  else {
    const scene = scenes.find(({ cap, kind }) => cap === a || kind === a);
    if (!scene) throw new Error(`no scene ${a}; there are ${scenes.map(({ cap, kind }) => cap ?? kind).join(", ")}`);
    const count = Number(b ?? 20);
    seconds = Array.from({ length: count }, (_, i) => scene.at + ((scene.d - 0.1) * i) / (count - 1));
  }
  for (const [i, at] of seconds.entries()) await shoot(first, Math.round(at * FPS), 0.85, `out/${String(i).padStart(3, "0")}.jpg`);
  console.log(seconds.map((at) => at.toFixed(1)).join(" "));
} else if (mode === "all") {
  mkdirSync("full", { recursive: true });
  const from = Number(a ?? 0);
  const to = Math.min(Number(b ?? total), total);
  const began = Date.now();
  let next = from;
  let done = 0;
  const report = setInterval(() => {
    const spent = (Date.now() - began) / 1000;
    console.log(
      `${Math.round((100 * done) / (to - from))}% ${done}/${to - from} frames, ${Math.round((spent / done) * (to - from - done))}s left`,
    );
  }, 5_000);
  const pages = [first, ...(await Promise.all(Array.from({ length: PAGES - 1 }, open)))];
  await Promise.all(
    pages.map(async (page) => {
      while (next < to) {
        const start = next;
        next += 30;
        for (let frame = start; frame < Math.min(start + 30, to); frame++) {
          await shoot(page, frame, 0.94, `full/${String(frame).padStart(5, "0")}.jpg`);
          done++;
        }
      }
    }),
  );
  clearInterval(report);
  console.log(`${done} frames in ${Math.round((Date.now() - began) / 1000)}s`);
} else {
  console.error("stills | times | all");
  process.exitCode = 1;
}
await browser.close();
server.close();

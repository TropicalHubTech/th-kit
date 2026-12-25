// Do two built pages draw the same stretch? node same-picture.mjs <page that drew what is kept> <page of now> <from> <to> [how many instants]
// Both in the same browser, at the same instants, and the pictures have to be equal byte for byte. Never compare a page with the finished
// file: the browser of the renderer breaks lines and paints in another way, and everything looks changed.
// The kept page has no takes, only their sums (`takes.sha1`, written by `render-changed.sh`): another take is another picture.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { resolve } from "node:path";
const { chromium } = createRequire(import.meta.url)("playwright-core");
const [kept, now, ...numbers] = process.argv.slice(2);
const [from, to, many = 16] = numbers.map(Number);
const end = (isSame, says) => {
  console.log(`${from}-${to} ${isSame ? "igual" : "DIFERENTE"}: ${says}`);
  process.exit(isSame ? 0 : 1);
};
const types = { html: "text/html", js: "text/javascript", css: "text/css", png: "image/png", jpg: "image/jpeg", svg: "image/svg+xml", woff2: "font/woff2" };
const serve = (folder) =>
  createServer((request, response) => {
    const file = resolve(folder, `.${decodeURIComponent(request.url.split("?")[0])}`);
    if (!file.startsWith(resolve(folder)) || !existsSync(file)) return response.writeHead(404).end();
    response.writeHead(200, { "content-type": types[file.split(".").at(-1)] ?? "application/octet-stream" }).end(readFileSync(file));
  }).listen(0, "127.0.0.1");
const sums = Object.fromEntries(readFileSync(`${kept}/takes.sha1`, "utf8").trim().split("\n").map((line) => line.split(/\s+/).toReversed()));
const servers = [serve(kept), serve(now)];
const browser = await chromium.launch();
const open = async (server) => {
  const tab = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  await tab.route("**/*.{mp4,wav}", (route) => route.abort());
  await tab.goto(`http://127.0.0.1:${server.address().port}/index.html`);
  await tab.waitForFunction(() => window.__timelines?.main && document.fonts.status === "loaded");
  const clips = await tab.$$eval("video", (all) => all.map((one) => ({ id: one.id, src: one.getAttribute("src"), start: +one.dataset.start, lasts: +one.dataset.duration, media: +one.dataset.mediaStart })));
  return { tab, clips: clips.filter(({ start, lasts }) => start < to && start + lasts > from) };
};
let [isSame, says] = [true, `${many} instantes, byte a byte`];
try {
  const pages = await Promise.all(servers.map(open));
  if (JSON.stringify(pages[0].clips.map(({ start, ...one }) => one)) !== JSON.stringify(pages[1].clips.map(({ start, ...one }) => one))) [isSame, says] = [false, "outras gravações"];
  for (const src of new Set(pages[1].clips.map(({ src }) => src)))
    if (sums[src] !== createHash("sha1").update(readFileSync(`${now}/${src}`)).digest("hex")) [isSame, says] = [false, `a gravação ${src} mudou`];
  for (let index = 0; isSame && index < many; index++) {
    const at = Math.round((from + ((index + 0.5) * (to - from)) / many) * 60) / 60;
    const pictures = await Promise.all(pages.map(async ({ tab, clips }) => {
      // The Chromium of the tests may not read H.264: each window gets its frame as a picture, the same one in both.
      const frames = clips.map(({ id, src, start, lasts, media }) => {
        if (at < start || at >= start + lasts) return { id };
        const { stdout } = spawnSync("ffmpeg", ["-v", "error", "-ss", String(Math.max(0, media + at - start - 0.004)), "-i", resolve(now, src), "-frames:v", "1", "-vf", "scale=iw/2:-1", "-f", "image2pipe", "-c:v", "mjpeg", "-q:v", "3", "-"], { maxBuffer: 1e8 });
        return { id, picture: `data:image/jpeg;base64,${stdout.toString("base64")}` };
      });
      await tab.evaluate(async ({ at, frames }) => {
        for (const { id, picture } of frames) {
          const video = document.getElementById(id);
          if (!video.still) {
            const { left, top, width, height } = video.style;
            video.after((video.still = Object.assign(new Image(), { style: `position:absolute;left:${left || 0};top:${top || 0};width:${width};height:${height};max-width:none` })));
          }
          video.still.style.opacity = picture ? 1 : 0;
          if (picture) (video.still.src = picture), await video.still.decode();
        }
        window.__timelines.main.seek(at, false);
        await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      }, { at, frames });
      return tab.screenshot();
    }));
    if (!pictures[0].equals(pictures[1])) [isSame, says] = [false, `outra imagem em ${at.toFixed(2)} s`];
  }
} finally {
  await browser.close();
  for (const server of servers) server.close();
}
end(isSame, says);

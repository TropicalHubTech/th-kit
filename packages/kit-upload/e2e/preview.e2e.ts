// `watchFilePreview` in a real Chrome: what it offers to show, the browser draws or plays, and the rest it says it cannot.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { type Browser, chromium, type Page } from "playwright-core";

let browser: Browser;
let page: Page;
let server: ReturnType<typeof Bun.serve>;

beforeAll(async () => {
  const built = await Bun.build({
    entrypoints: [new URL("../src/preview.ts", import.meta.url).pathname],
    target: "browser",
  });
  const script = await built.outputs[0]!.text();
  server = Bun.serve({
    port: 0,
    fetch: (request) =>
      new URL(request.url).pathname === "/preview.js"
        ? new Response(script, { headers: { "content-type": "text/javascript" } })
        : new Response("<!doctype html><title>t</title>", {
            headers: { "content-type": "text/html" },
          }),
  });
  browser = await chromium.launch({
    channel: "chrome",
    headless: true,
    args: ["--autoplay-policy=no-user-gesture-required"],
  });
  page = await browser.newPage();
  await page.goto(server.url.href);
});

afterAll(async () => {
  await browser?.close();
  await server?.stop(true);
});

test("pictures, recordings and drawings are shown, and what Chrome cannot open is said", async () => {
  const kinds = await page.evaluate(async () => {
    const { watchFilePreview } = await import(`${location.origin}/preview.js`);
    const canvas = document.createElement("canvas");
    canvas.width = 32;
    canvas.height = 32;
    const context = canvas.getContext("2d")!;
    const record = async (stream: MediaStream, type: string) => {
      const recorder = new MediaRecorder(stream, { mimeType: type });
      const parts: Blob[] = [];
      const stopped = new Promise((resolve) => (recorder.onstop = resolve));
      recorder.ondataavailable = (event) => void parts.push(event.data);
      recorder.start();
      for (let frame = 0; frame < 10; frame += 1) {
        context.fillStyle = frame % 2 ? "red" : "blue";
        context.fillRect(0, 0, 32, 32);
        await new Promise((resolve) => setTimeout(resolve, 30));
      }
      recorder.stop();
      await stopped;
      return new Blob(parts, { type });
    };
    const audio = new AudioContext();
    const sound = audio.createMediaStreamDestination();
    const tone = audio.createOscillator();
    tone.connect(sound);
    tone.start();
    const png = await new Promise<Blob>((resolve) => canvas.toBlob((blob) => resolve(blob!)));
    const heic = new Uint8Array([0, 0, 0, 24, ...new TextEncoder().encode("ftypheic")]);
    const files = {
      picture: png,
      video: await record(canvas.captureStream(), "video/webm"),
      voice: await record(sound.stream, "audio/webm"),
      drawing: new Blob(['<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"/>']),
      heic: new Blob([heic], { type: "image/jpeg" }),
      page: new Blob(["<!doctype html><p>hi"], { type: "image/png" }),
    };
    const answers: Record<string, string> = {};
    for (const [name, file] of Object.entries(files))
      answers[name] = await new Promise<string>((resolve) => {
        watchFilePreview(file, ({ kind }: { kind: string }) => {
          if (kind !== "reading") resolve(kind);
        });
      });
    return answers;
  });
  expect(kinds).toEqual({
    picture: "image",
    video: "video",
    voice: "audio",
    drawing: "image",
    heic: "file",
    page: "file",
  });
});

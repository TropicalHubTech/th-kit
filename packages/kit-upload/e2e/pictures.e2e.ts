// `readPicture` in a real Chrome: what a person chooses, whatever it is, becomes a file that `treatLogo` opens.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { type Browser, chromium, type Page } from "playwright-core";
import sharp from "sharp";
import { treatLogo } from "../src/pictures/index.ts";

let browser: Browser;
let page: Page;
let server: ReturnType<typeof Bun.serve>;

beforeAll(async () => {
  const built = await Bun.build({
    entrypoints: [new URL("../src/pictures/client.ts", import.meta.url).pathname],
    target: "browser",
  });
  const script = await built.outputs[0]!.text();
  server = Bun.serve({
    port: 0,
    fetch: (request) =>
      new URL(request.url).pathname === "/client.js"
        ? new Response(script, { headers: { "content-type": "text/javascript" } })
        : new Response("<!doctype html><title>t</title>", {
            headers: { "content-type": "text/html" },
          }),
  });
  browser = await chromium.launch({ channel: "chrome", headless: true });
  page = await browser.newPage();
  await page.goto(server.url.href);
});

afterAll(async () => {
  await browser?.close();
  await server?.stop(true);
});

async function read(bytes: Uint8Array, name: string, type: string, maxBytes?: number) {
  const answer = await page.evaluate(
    async ({ base64, name, type, options }) => {
      const { readPicture } = await import(`${location.origin}/client.js`);
      const sent = Uint8Array.from(atob(base64), (letter) => letter.charCodeAt(0));
      try {
        const { file, isSmall } = await readPicture(new File([sent], name, { type }), options);
        const bytes = [...new Uint8Array(await file.arrayBuffer())];
        return { bytes, name: file.name, type: file.type, isSmall };
      } catch (error) {
        return { refused: (error as Error).name };
      }
    },
    {
      base64: Buffer.from(bytes).toString("base64"),
      name,
      type,
      options: maxBytes === undefined ? {} : { maxBytes },
    },
  );
  if ("refused" in answer) return answer;
  const file = new Uint8Array(answer.bytes);
  const { width, height, format } = await sharp(file).metadata();
  return { ...answer, bytes: file, width, height, format };
}
const flat = (width: number, height: number) =>
  sharp({ create: { width, height, channels: 3, background: "#0a4a78" } });

test("a file the server opens and that is not too large goes as it is", async () => {
  const sent = new Uint8Array(await flat(300, 200).jpeg().toBuffer());
  const { bytes, ...rest } = (await read(sent, "logo.jpg", "image/jpeg")) as { bytes: Uint8Array };
  expect(bytes).toEqual(sent);
  expect(rest).toMatchObject({ name: "logo.jpg", isSmall: false });
});

test("a drawing made of lines, a format the server does not open and a wrong extension are drawn as PNG", async () => {
  const svg = new TextEncoder().encode(
    '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><rect width="40" height="20" fill="#0a4a78"/></svg>',
  );
  const drawing = await read(svg, "logo.svg", "image/svg+xml");
  expect(drawing).toMatchObject({ name: "logo.png", format: "png", width: 1024, height: 512 });
  expect(drawing).toMatchObject({ isSmall: false });
  expect((await treatLogo((drawing as { bytes: Uint8Array }).bytes)).contentType).toBe(
    "image/webp",
  );
  const avif = new Uint8Array(await flat(300, 200).avif().toBuffer());
  expect(await read(avif, "logo.png", "image/png")).toMatchObject({ format: "png", width: 300 });
});

test("a picture that is too large is made smaller until it fits, and a tiny one says so", async () => {
  const wide = new Uint8Array(await flat(4096, 1024).png().toBuffer());
  expect(await read(wide, "wide.png", "image/png")).toMatchObject({ width: 2048, height: 512 });
  // Noise does not compress: only fewer pixels make it lighter.
  const noise = await sharp({
    create: {
      width: 1200,
      height: 1200,
      channels: 3,
      background: "#fff",
      noise: { type: "gaussian", mean: 128, sigma: 60 },
    },
  })
    .png()
    .toBuffer();
  const fitted = await read(new Uint8Array(noise), "noise.png", "image/png", 600_000);
  expect((fitted as { bytes: Uint8Array }).bytes.byteLength).toBeLessThanOrEqual(600_000);
  const tiny = new Uint8Array(await flat(48, 48).png().toBuffer());
  expect(await read(tiny, "tiny.png", "image/png")).toMatchObject({ isSmall: true, width: 48 });
});

test("what is not a picture is refused by name", async () => {
  const text = new TextEncoder().encode("not a picture");
  expect(await read(text, "photo.png", "image/png")).toEqual({ refused: "UnreadablePictureError" });
});

const viewBoxOnly = (attributes: string) =>
  new TextEncoder().encode(
    `<svg xmlns="http://www.w3.org/2000/svg" ${attributes} viewBox="0 0 100 400"><rect width="100" height="400" fill="#0a4a78"/></svg>`,
  );

test("a drawing with a viewBox and no size of its own keeps the proportions of its viewBox", async () => {
  for (const attributes of ["", 'width="100%" height="100%"']) {
    const drawing = await read(viewBoxOnly(attributes), "logo.svg", "image/svg+xml");
    expect(drawing).toMatchObject({ format: "png", width: 256, height: 1024 });
  }
});

test("a size written with a plus sign is the drawing's own, and is kept", async () => {
  const drawing = await read(
    viewBoxOnly('width="+400" height="+100" preserveAspectRatio="none"'),
    "logo.svg",
    "image/svg+xml",
  );
  expect(drawing).toMatchObject({ format: "png", width: 1024, height: 256 });
});

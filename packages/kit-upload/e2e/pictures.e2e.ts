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

/** Grain that does not compress, as in a photo; see-through to the left of `clearTo`. */
function grain(width: number, height: number, clearTo = 0) {
  const data = Buffer.alloc(width * height * 4);
  let seed = 1;
  for (let at = 0; at < data.length; at += 4) {
    seed = (seed * 48271) % 2147483647;
    const isClear = (at / 4) % width < clearTo;
    data.set(isClear ? [0, 0, 0, 0] : [seed & 255, (seed >> 8) & 255, (seed >> 16) & 255, 255], at);
  }
  return sharp(data, { raw: { width, height, channels: 4 } });
}

const pixelAt = async (bytes: Uint8Array, left: number, top: number) => [
  ...(await sharp(bytes)
    .ensureAlpha()
    .extract({ left, top, width: 1, height: 1 })
    .raw()
    .toBuffer()),
];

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
  expect(await read(wide, "wide.png", "image/png")).toMatchObject({
    width: 1600,
    height: 400,
    format: "png",
  });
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

test("a photo of a camera travels upright and no larger than the server uses", async () => {
  // Lying on its side, red before blue: upright, red is above.
  const half = await sharp({
    create: { width: 2000, height: 3000, channels: 3, background: "#dc1428" },
  })
    .png()
    .toBuffer();
  const camera = await flat(4000, 3000)
    .composite([{ input: half, left: 0, top: 0 }])
    .withMetadata({ orientation: 6 })
    .jpeg()
    .toBuffer();
  const sent = await read(new Uint8Array(camera), "IMG.jpg", "image/jpeg");
  expect(sent).toMatchObject({ name: "IMG.jpg", format: "jpeg", width: 1200, height: 1600 });
  const [red = 0, , blue = 0] = await pixelAt((sent as { bytes: Uint8Array }).bytes, 600, 200);
  expect(red).toBeGreaterThan(blue);
});

test("a photo saved as PNG is compressed, and what is see-through in it stays so", async () => {
  const photo = new Uint8Array(await grain(800, 600, 400).png().toBuffer());
  // A name and a type that lie must not make a JPEG of it.
  for (const [name, type] of [
    ["cut-out.png", "image/png"],
    ["cut-out.jpg", "image/jpeg"],
  ] as const) {
    const sent = await read(photo, name, type);
    expect(sent).toMatchObject({ name: "cut-out.webp", format: "webp", width: 800 });
    const { bytes } = sent as { bytes: Uint8Array };
    expect((await pixelAt(bytes, 100, 300))[3]).toBe(0);
    expect((await pixelAt(bytes, 600, 300))[3]).toBe(255);
  }
});

test("where the browser cannot write WebP, only what has nothing see-through becomes JPEG", async () => {
  await page.evaluate(() => {
    const write = HTMLCanvasElement.prototype.toBlob;
    // As a browser without it does: asked for WebP, it answers PNG.
    HTMLCanvasElement.prototype.toBlob = function (done, type, quality) {
      write.call(this, done, type === "image/webp" ? "image/png" : type, quality);
    };
  });
  try {
    const cutOut = new Uint8Array(await grain(800, 600, 400).png().toBuffer());
    const kept = await read(cutOut, "cut-out.png", "image/png");
    expect(kept).toMatchObject({ format: "png" });
    expect((await pixelAt((kept as { bytes: Uint8Array }).bytes, 100, 300))[3]).toBe(0);
    const opaque = new Uint8Array(await grain(800, 600).png().toBuffer());
    expect(await read(opaque, "photo.png", "image/png")).toMatchObject({
      name: "photo.jpg",
      format: "jpeg",
    });
  } finally {
    await page.reload();
  }
});

test("a heavy file that drawing again would not make lighter goes as it is, and never with fewer pixels", async () => {
  const soiled = new Uint8Array(await grain(800, 800).jpeg({ quality: 50 }).toBuffer());
  for (const maxBytes of [undefined, soiled.length + 1000]) {
    const sent = await read(soiled, "grain.jpg", "image/jpeg", maxBytes);
    expect((sent as { bytes: Uint8Array }).bytes).toEqual(soiled);
  }
});

test("a heavy JPEG in the colors of print is left for the server, which converts them by their profile", async () => {
  const print = new Uint8Array(
    await grain(800, 800).toColorspace("cmyk").jpeg({ quality: 100 }).toBuffer(),
  );
  const sent = await read(print, "print.jpg", "image/jpeg");
  expect((sent as { bytes: Uint8Array }).bytes).toEqual(print);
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

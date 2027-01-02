// Firefox draws squeezed an SVG that has no size of its own: `readPicture` has to give it one. On a computer without the Firefox of
// Playwright (`bunx playwright-core install firefox`, from this package) it is skipped; CI installs it, and fails without it.
import { existsSync } from "node:fs";
import { expect, test } from "bun:test";
import { firefox } from "playwright-core";

test.skipIf(!process.env.CI && !existsSync(firefox.executablePath()))(
  "in Firefox, a drawing with only a viewBox fills the picture made of it",
  async () => {
    const built = await Bun.build({
      entrypoints: [new URL("../src/pictures/client.ts", import.meta.url).pathname],
      target: "browser",
    });
    const script = await built.outputs[0]!.text();
    const server = Bun.serve({
      port: 0,
      fetch: (request) =>
        new URL(request.url).pathname === "/client.js"
          ? new Response(script, { headers: { "content-type": "text/javascript" } })
          : new Response("<!doctype html><title>t</title>", {
              headers: { "content-type": "text/html" },
            }),
    });
    const browser = await firefox.launch({ headless: true });
    try {
      const page = await browser.newPage();
      await page.goto(server.url.href);
      const shares = await page.evaluate(async () => {
        const { readPicture } = await import(`${location.origin}/client.js`);
        const answers: number[] = [];
        for (const size of ["", 'width="100%" height="100%"']) {
          // Latin-1, as old drawing programs write: rewriting the file must not garble it.
          const source = `<?xml version="1.0" encoding="ISO-8859-1"?><svg xmlns="http://www.w3.org/2000/svg" ${size} viewBox="0 0 100 100"><title>\xe9</title><rect width="100" height="100" fill="#000"/></svg>`;
          const bytes = Uint8Array.from(source, (letter) => letter.charCodeAt(0));
          const { file } = await readPicture(
            new File([bytes], "logo.svg", { type: "image/svg+xml" }),
          );
          const picture = await createImageBitmap(file);
          const context = new OffscreenCanvas(picture.width, picture.height).getContext("2d")!;
          context.drawImage(picture, 0, 0);
          const { data } = context.getImageData(0, 0, picture.width, picture.height);
          let drawn = 0;
          for (let at = 3; at < data.length; at += 4) if (data[at]! > 128) drawn += 1;
          answers.push(drawn / (picture.width * picture.height));
        }
        return answers;
      });
      // The square fills its viewBox, so all of the picture is drawn.
      for (const share of shares) expect(share).toBeGreaterThan(0.99);
    } finally {
      await browser.close();
      await server.stop(true);
    }
  },
);

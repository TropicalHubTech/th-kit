// What the treatment promises, on pictures drawn here: a logo comes out whole, centered and on its own color; a person, upright
// and framed by the face.
import { describe, expect, test } from "bun:test";
import sharp from "sharp";
import { originalOf, treatLogo, treatPortrait, UnreadableImageError } from "./index.ts";

type Color = readonly [number, number, number];
const BLUE: Color = [6, 74, 120];
const RED: Color = [220, 20, 40];
const WHITE: Color = [255, 255, 255];
const rgb = (color: Color) => `rgb(${color.join(",")})`;
const drawn = (width: number, height: number, body: string) =>
  sharp(
    Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${body}</svg>`,
    ),
  );
const rect = (x: number, y: number, width: number, height: number, color: Color, radius = 0) =>
  `<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="${radius}" fill="${rgb(color)}"/>`;

async function opened(bytes: Uint8Array) {
  const { data, info } = await sharp(bytes)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const isNear = (x: number, y: number, color: Color) => {
    const at = (y * info.width + x) * 4;
    return (
      data[at + 3] === 255 &&
      color.every((channel, index) => Math.abs(channel - (data[at + index] as number)) <= 6)
    );
  };
  return {
    side: info.width,
    isSquare: info.width === info.height,
    cornersAre: (color: Color) => {
      const last = info.width - 1;
      return [0, last].every((x) => [0, last].every((y) => isNear(x, y, color)));
    },
    /** Where a color shows, in shares of the side. */
    extentOf(color: Color) {
      let [left, top, right, bottom] = [info.width, info.height, -1, -1];
      for (let y = 0; y < info.height; y += 1)
        for (let x = 0; x < info.width; x += 1) {
          if (!isNear(x, y, color)) continue;
          left = Math.min(left, x);
          right = Math.max(right, x);
          top = Math.min(top, y);
          bottom = Math.max(bottom, y);
        }
      return {
        width: (right - left + 1) / info.width,
        height: (bottom - top + 1) / info.width,
        middleX: (left + right + 1) / 2 / info.width,
        middleY: (top + bottom + 1) / 2 / info.width,
      };
    },
  };
}

describe("a logo", () => {
  test("off center on its own color comes out centered, whole and undistorted, with that color to the edges", async () => {
    const sent = await drawn(900, 500, rect(0, 0, 900, 500, BLUE) + rect(80, 60, 300, 150, WHITE))
      .jpeg({ quality: 70 })
      .toBuffer();
    const treated = await opened((await treatLogo(sent)).bytes);
    const mark = treated.extentOf(WHITE);
    expect(treated.isSquare).toBe(true);
    expect(treated.cornersAre(BLUE)).toBe(true);
    expect(mark.width / mark.height).toBeCloseTo(2, 1);
    expect(mark.middleX).toBeCloseTo(0.5, 1);
    expect(mark.middleY).toBeCloseTo(0.5, 1);
    expect(mark.width).toBeGreaterThan(0.6);
  });

  test("on a colored tile in the middle of a white page loses the page", async () => {
    const sent = await drawn(
      1000,
      700,
      rect(0, 0, 1000, 700, WHITE) + rect(350, 200, 300, 280, BLUE) + rect(440, 280, 120, 120, RED),
    )
      .png()
      .toBuffer();
    const treated = await opened((await treatLogo(sent)).bytes);
    expect(treated.cornersAre(BLUE)).toBe(true);
    expect(treated.extentOf(RED).width).toBeGreaterThan(0.5);
  });

  test("on a colored tile that compression soiled loses the page just the same", async () => {
    const page = rect(0, 0, 400, 400, WHITE);
    const letter = rect(150, 160, 40, 80, WHITE) + rect(210, 160, 40, 80, WHITE);
    for (const quality of [70, 80, 90])
      for (const tile of [rect(40, 40, 320, 320, RED, 70), rect(40, 130, 320, 140, RED)]) {
        const bytes = await drawn(400, 400, page + tile + letter)
          .jpeg({ quality })
          .toBuffer();
        const logo = await opened((await treatLogo(bytes)).bytes);
        expect([quality, tile, logo.isSquare && logo.cornersAre(RED)]).toEqual([
          quality,
          tile,
          true,
        ]);
      }
  });

  test("small, with a faint part, keeps it: what is light is drawn too", async () => {
    const page = rect(0, 0, 96, 96, WHITE);
    const ring = '<circle cx="48" cy="48" r="38" fill="none" stroke="#d9d9d9" stroke-width="4"/>';
    const sent = await drawn(96, 96, page + ring + rect(38, 38, 20, 20, RED))
      .png()
      .toBuffer();
    const red = (await opened((await treatLogo(sent)).bytes)).extentOf(RED);
    // Without the ring, the square would be the whole logo and take most of the tile.
    expect(red.width).toBeLessThan(0.3);
  });

  test("on a tile with see-through rounded corners fills them with the tile's color", async () => {
    const sent = await drawn(
      400,
      400,
      rect(0, 0, 400, 400, BLUE, 90) + rect(120, 120, 160, 160, RED),
    )
      .png()
      .toBuffer();
    expect((await opened((await treatLogo(sent)).bytes)).cornersAre(BLUE)).toBe(true);
  });

  test("that is a ring keeps being one: its color is not taken for the ground", async () => {
    const sent = await drawn(
      600,
      600,
      rect(0, 0, 600, 600, WHITE) +
        rect(150, 150, 300, 300, BLUE) +
        rect(200, 200, 200, 200, WHITE),
    )
      .png()
      .toBuffer();
    const treated = await opened((await treatLogo(sent)).bytes);
    expect(treated.cornersAre(WHITE)).toBe(true);
    expect(treated.extentOf(BLUE).width).toBeLessThan(0.9);
  });

  test("on nothing gets a ground it can be read on: white when dark, dark when white", async () => {
    const markOf = async (color: Color) =>
      opened(
        (
          await treatLogo(
            await drawn(500, 200, rect(50, 50, 300, 90, color))
              .png()
              .toBuffer(),
          )
        ).bytes,
      );
    expect((await markOf(BLUE)).cornersAre(WHITE)).toBe(true);
    const light = await markOf(WHITE);
    expect(light.cornersAre(WHITE)).toBe(false);
    expect(light.extentOf(WHITE).width).toBeGreaterThan(0.6);
  });

  test("that goes to its edges, as a gradient, is shown whole", async () => {
    const sent = await drawn(
      800,
      400,
      `<defs><linearGradient id="g"><stop stop-color="#ff7a00"/><stop offset="1" stop-color="#2000d0"/></linearGradient></defs><rect width="800" height="400" fill="url(#g)"/>${rect(200, 100, 400, 200, WHITE)}`,
    )
      .png()
      .toBuffer();
    const mark = (await opened((await treatLogo(sent)).bytes)).extentOf(WHITE);
    expect(mark.width).toBeCloseTo(0.5, 1);
    expect(mark.width / mark.height).toBeCloseTo(2, 1);
  });
});

describe("a logo is never swallowed by its own tile", () => {
  /** Two bars and a beam, cropped to their limits: most of the edge is the drawing. */
  const dense = (color: Color) =>
    rect(0, 0, 400, 60, color) + rect(0, 0, 60, 200, color) + rect(340, 0, 60, 200, color);
  const treated = async (body: string, width = 400, height = 200) =>
    opened((await treatLogo(await drawn(width, height, body).png().toBuffer())).bytes);

  test("cropped to its limits, on nothing or on white", async () => {
    for (const color of [BLUE, WHITE]) {
      const mark = await treated(dense(color));
      expect(mark.cornersAre(color)).toBe(false);
      expect(mark.extentOf(color).width).toBeGreaterThan(0.6);
    }
    const onWhite = await treated(rect(0, 0, 400, 200, WHITE) + dense(BLUE));
    expect(onWhite.cornersAre(BLUE)).toBe(false);
    expect(onWhite.extentOf(BLUE).width).toBeGreaterThan(0.6);
  });

  test("a letter that is a hole in the tile still shows, whatever the color of the tile", async () => {
    const hole = (color: Color) =>
      `<path fill-rule="evenodd" fill="${rgb(color)}" d="M0 0h400v400H0zM140 100v200h120V100z"/>`;
    expect((await treated(hole(BLUE), 400, 400)).extentOf(WHITE).height).toBeGreaterThan(0.6);
    expect((await treated(hole(WHITE), 400, 400)).extentOf([22, 24, 29]).height).toBeGreaterThan(
      0.6,
    );
  });

  test("what is drawn up to a rounded corner stays when the corner is filled", async () => {
    const body = `<defs><clipPath id="c"><rect width="400" height="400" rx="90"/></clipPath></defs><g clip-path="url(#c)">${rect(0, 0, 400, 400, BLUE)}<path d="M0 60L60 0h40L0 100z" fill="${rgb(RED)}"/>${rect(160, 160, 160, 160, WHITE)}</g>`;
    const icon = await treated(body, 400, 400);
    expect(icon.cornersAre(BLUE)).toBe(true);
    expect(icon.extentOf(RED).width).toBeGreaterThan(0.1);
  });

  test("a white frame on nothing gets a ground it shows on", async () => {
    const frame = `<rect x="20" y="20" width="360" height="360" rx="80" fill="none" stroke="#fff" stroke-width="40"/>`;
    const treatedFrame = await treated(frame, 400, 400);
    expect(treatedFrame.cornersAre(WHITE)).toBe(false);
    expect(treatedFrame.extentOf(WHITE).width).toBeGreaterThan(0.6);
  });

  test("an icon of two colors saved on a white page loses the white of its corners", async () => {
    const icon = `<defs><clipPath id="c"><rect width="400" height="400" rx="90"/></clipPath></defs>${rect(0, 0, 400, 400, WHITE)}<g clip-path="url(#c)">${rect(0, 0, 400, 200, BLUE)}${rect(0, 200, 400, 200, RED)}</g>`;
    const treatedIcon = await treated(icon, 400, 400);
    expect(treatedIcon.extentOf(WHITE).width).toBeLessThanOrEqual(0);
    expect(treatedIcon.extentOf(BLUE).width).toBeGreaterThan(0.95);
  });

  test("a thin first letter is not taken for a leftover of the crop", async () => {
    const body = rect(0, 0, 12, 150, BLUE) + rect(60, 0, 940, 150, RED);
    expect((await treated(body, 1000, 150)).extentOf(BLUE).width).toBeGreaterThan(0);
  });
});

describe("what is served of a logo", () => {
  /** How a WebP file says whether it kept every pixel (`VP8L`) or compressed them (`VP8 `). */
  const kindOf = (bytes: Uint8Array) => new TextDecoder().decode(bytes.subarray(12, 16));
  const body =
    rect(0, 0, 600, 600, WHITE) + `<circle cx="300" cy="300" r="190" fill="${rgb(BLUE)}"/>`;

  test("is exact while that is light", async () => {
    const sent = await drawn(600, 600, body + rect(220, 220, 160, 160, RED))
      .png()
      .toBuffer();
    expect(kindOf((await treatLogo(sent)).bytes)).toBe("VP8L");
  });

  test("is compressed when keeping it exact would weigh much more", async () => {
    // What a JPEG leaves on a flat drawing, every pixel of which would have to be kept.
    const sent = await drawn(600, 600, body).jpeg({ quality: 80 }).toBuffer();
    expect(kindOf((await treatLogo(sent)).bytes)).toBe("VP8 ");
  });
});

describe("the photo of a person", () => {
  const FACE = `<g transform="translate(380 700)"><ellipse cx="100" cy="95" rx="92" ry="110" fill="#3a2a20"/><ellipse cx="100" cy="112" rx="72" ry="92" fill="#e2b596"/><rect x="70" y="190" width="60" height="60" fill="#c99a7c"/><path d="M-20 330c0-70 60-95 120-95s120 25 120 95z" fill="#33557a"/><path d="M28 70c20-30 124-30 144 0-30-14-114-14-144 0z" fill="#3a2a20"/><g fill="#4b3427"><rect x="48" y="84" width="38" height="8" rx="4"/><rect x="114" y="84" width="38" height="8" rx="4"/></g><g fill="#a87860"><ellipse cx="67" cy="104" rx="20" ry="11"/><ellipse cx="133" cy="104" rx="20" ry="11"/></g><g fill="#fff"><ellipse cx="67" cy="105" rx="15" ry="7"/><ellipse cx="133" cy="105" rx="15" ry="7"/></g><g fill="#221"><circle cx="67" cy="105" r="7"/><circle cx="133" cy="105" r="7"/></g><path d="M92 105l-6 42h28l-6-42z" fill="#eec7ab"/><path d="M84 146h32l-6 7H90z" fill="#9a6a52"/><path d="M70 168q30-10 60 0-30 22-60 0z" fill="#9a4038"/></g>`;

  test("is framed by the face, wherever in the photo it is", async () => {
    const sent = await drawn(760, 1400, rect(0, 0, 760, 1400, [185, 194, 200]) + FACE)
      .blur(2)
      .jpeg()
      .toBuffer();
    const treated = await opened((await treatPortrait(sent)).bytes);
    const skin = treated.extentOf([226, 181, 150]);
    expect(treated.isSquare).toBe(true);
    expect(skin.middleX).toBeCloseTo(0.5, 1);
    expect(skin.width).toBeGreaterThan(0.2);
    // With room around it: a flat wall is not a margin to be trimmed.
    expect(skin.width).toBeLessThan(0.6);
  });

  test("comes out upright, and neither it nor the original kept says where it was taken", async () => {
    // Red above blue once turned as the camera asks.
    const sent = await drawn(400, 400, rect(0, 0, 200, 400, RED) + rect(200, 0, 200, 400, BLUE))
      .withExif({ IFD0: { Model: "Camera" }, IFD3: { GPSLatitude: "23/1 33/1 0/1" } })
      .withMetadata({ orientation: 6 })
      .jpeg()
      .toBuffer();
    expect((await sharp(sent).metadata()).exif).toBeDefined();
    const { bytes } = await treatPortrait(sent);
    const red = (await opened(bytes)).extentOf(RED);
    expect(red.width).toBeGreaterThan(0.95);
    expect(red.middleY).toBeCloseTo(0.25, 1);
    for (const kept of [bytes, (await originalOf(sent)).bytes])
      expect((await sharp(kept).metadata()).exif).toBeUndefined();
  });
});

test("what does not open is refused by name, and so is a small file that opens into too many pixels", async () => {
  const huge = await sharp({
    create: { width: 9000, height: 9000, channels: 3, background: "#fff" },
  })
    .png()
    .toBuffer();
  for (const bytes of [new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2]), huge])
    for (const treat of [treatLogo, treatPortrait, originalOf])
      await expect(treat(bytes)).rejects.toBeInstanceOf(UnreadableImageError);
});

// Which failures are the file's fault. A server without memory or out of time must not tell a person that their file is bad.
import { describe, expect, test } from "bun:test";
import sharp from "sharp";
import { originalOf, reading, UnreadableImageError } from "./index.ts";

describe("a failure that is not the file's goes up as it is", () => {
  // Said by sharp 0.35 when it ran out of memory or of time, and what a failure of our own code looks like.
  test.each([
    "Input buffer has corrupt header: vips_tracked: out of memory -- size == 91MB",
    "VipsJpeg: Insufficient memory (case 4)",
    'timeout: 45% complete\nVipsImage: killed for image "temp-371"',
    "source: bad seek to 1024\nheif: Invalid input: Unspecified: Memory allocation error (2.0)",
    "ENOENT: no such file or directory",
  ])("%s", async (message) => {
    const failure = new Error(message);
    await expect(reading(() => Promise.reject(failure))).rejects.toBe(failure);
  });
});

describe("a damaged file is refused by name", () => {
  const drawn = () =>
    sharp({
      create: {
        width: 300,
        height: 200,
        channels: 4,
        background: "#0a4a78",
        noise: { type: "gaussian", mean: 128, sigma: 60 },
      },
    });
  const half = (bytes: Buffer) => bytes.subarray(0, bytes.length / 2);

  test.each([
    ["a JPEG cut short", async () => half(await drawn().jpeg().toBuffer())],
    ["a PNG cut short", async () => half(await drawn().png().toBuffer())],
    ["a WebP cut short", async () => half(await drawn().webp().toBuffer())],
    ["a GIF cut short", async () => half(await drawn().gif().toBuffer())],
    [
      // The library says only "Unknown error" of this one.
      "a PNG whose header does not add up",
      async () => {
        const bytes = await drawn().png().toBuffer();
        bytes[29] = (bytes[29] as number) ^ 0xff;
        return bytes;
      },
    ],
  ])("%s", async (_name, damaged) => {
    await expect(originalOf(await damaged())).rejects.toBeInstanceOf(UnreadableImageError);
  });
});

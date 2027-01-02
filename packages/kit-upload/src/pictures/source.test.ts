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
  test("also when the reading throws before its first wait", async () => {
    const work = () => sharp(new Uint8Array()).toBuffer();
    expect(work).toThrow();
    await expect(reading(work)).rejects.toBeInstanceOf(UnreadableImageError);
  });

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
    // A color profile the library cannot use is said first, and what is wrong with the picture only after it.
    [
      "a JPEG cut short, with an odd color profile",
      async () => {
        const bytes = await drawn().removeAlpha().withIccProfile("p3").jpeg().toBuffer();
        // The version of the profile, eight bytes into it; its signature is at the thirty sixth.
        bytes[bytes.indexOf("acsp") - 28] = 0x09;
        return bytes.subarray(0, bytes.length * 0.7);
      },
    ],
    [
      // Nothing but the profile is said of this one: its connection space is garbled.
      "a CMYK JPEG whose profile is of another color space",
      async () => {
        const bytes = await drawn()
          .removeAlpha()
          .toColourspace("cmyk")
          .withIccProfile("cmyk")
          .jpeg()
          .toBuffer();
        bytes.write("????", bytes.indexOf("acsp") - 16);
        return bytes;
      },
    ],
    [
      "a TIFF that says it has two bands and holds three",
      async () => {
        const bytes = await drawn().removeAlpha().tiff({ compression: "deflate" }).toBuffer();
        // The entry of SamplesPerPixel in the directory: tag 277, a short, one of them.
        const entry = bytes.indexOf(Buffer.from([0x15, 0x01, 3, 0, 1, 0, 0, 0]));
        bytes.writeUInt16LE(2, entry + 8);
        return bytes;
      },
    ],
    [
      // The decoder calls its own limit a memory error.
      "an AVIF with more items than the decoder allows",
      async () => {
        const bytes = await drawn().avif().toBuffer();
        // After the name of the box come its version, its flags and the sizes of its fields, then the count.
        bytes.writeUInt16BE(0xffff, bytes.indexOf("iloc") + 10);
        return bytes;
      },
    ],
  ])("%s", async (_name, damaged) => {
    await expect(originalOf(await damaged())).rejects.toBeInstanceOf(UnreadableImageError);
  });
});

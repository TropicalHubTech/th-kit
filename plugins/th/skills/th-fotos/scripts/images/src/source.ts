// Reading what was sent: the only place that opens an image nobody has looked at yet.
import sharp, { type Sharp } from "sharp";

// Nothing is opened twice, so nothing is kept for a second time.
sharp.cache(false);

/** An image that cannot be opened: damaged, of another kind, or with more pixels than a picture needs. */
export class UnreadableImageError extends Error {
  constructor(cause?: unknown) {
    super("The image cannot be opened.", { cause });
    this.name = "UnreadableImageError";
  }
}

export interface TreatedImage {
  bytes: Uint8Array;
  contentType: "image/webp";
}

/** Raised when a treatment changes what it makes: whoever stores the pictures treats the old ones again from their originals. */
export const TREATMENT_REVISION = 1;

/** The side of a treated picture: twice the largest place that shows one. */
export const TREATED_SIDE = 512;

/** A small file can open into gigabytes, so the pixels are counted before they are read. The screens send a sixth of this. */
const MAX_PIXELS = 25_000_000;
const SECONDS_TO_OPEN = 10;
/** No treatment needs more than this, and the original is kept at no more than this. */
const SOURCE_SIDE = 1600;

/** Upright and in sRGB: the turn and the color profile the file asks for are applied before anything looks at the pixels. */
export function openImage(bytes: Uint8Array): Sharp {
  return sharp(bytes, { limitInputPixels: MAX_PIXELS, failOn: "error" })
    .timeout({ seconds: SECONDS_TO_OPEN })
    .autoOrient()
    .resize(SOURCE_SIDE, SOURCE_SIDE, { fit: "inside", withoutEnlargement: true });
}

let last: Promise<unknown> = Promise.resolve();

/** One picture open at a time: each takes hundreds of megabytes at its worst, and many may arrive together. */
export function reading<T>(work: () => Promise<T>): Promise<T> {
  const turn = last.then(work).catch((error: unknown) => {
    throw new UnreadableImageError(error);
  });
  last = turn.catch(() => {});
  return turn;
}

/**
 * What is kept to treat again later: the same picture, without what the camera wrote about the person (place, device, time) and no
 * larger than a treatment uses.
 */
export function originalOf(bytes: Uint8Array): Promise<TreatedImage> {
  return reading(async () => ({
    bytes: new Uint8Array(
      await openImage(bytes).webp({ quality: 95, alphaQuality: 100 }).toBuffer(),
    ),
    contentType: "image/webp",
  }));
}

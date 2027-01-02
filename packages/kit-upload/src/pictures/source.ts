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

/** An image with more pixels than are opened: nothing else is known to be wrong with it. */
export class ImageTooLargeError extends UnreadableImageError {
  constructor(cause?: unknown) {
    super(cause);
    this.message = "The image has too many pixels to be opened.";
    this.name = "ImageTooLargeError";
  }
}

export interface PictureLimits {
  /** The most pixels a file may open into (25,000,000). */
  maxPixels?: number | undefined;
}

export interface TreatedImage {
  bytes: Uint8Array;
  contentType: "image/webp";
}

/** Raised when a treatment changes what it makes: whoever stores the pictures treats the old ones again from their originals. */
export const TREATMENT_REVISION = 2;

/** The side of a treated picture: twice the largest place that shows one. */
export const TREATED_SIDE = 512;

/** A small file can open into gigabytes, so the pixels are counted before they are read. The screens send a sixth of this. */
const MAX_PIXELS = 25_000_000;
const SECONDS_TO_OPEN = 10;
/** No treatment needs more than this, and the original is kept at no more than this. */
const SOURCE_SIDE = 1600;

/** Reads no more than the header: what would not be opened is refused without waiting for a turn. */
export async function checkHeader(
  bytes: Uint8Array,
  { maxPixels = MAX_PIXELS }: PictureLimits = {},
) {
  await sharp(bytes, { limitInputPixels: maxPixels, failOn: "error" })
    .metadata()
    .catch((error: unknown) => {
      throw failureOf(error);
    });
}

/** Upright and in sRGB: the turn and the color profile the file asks for are applied before anything looks at the pixels. */
export function openImage(
  bytes: Uint8Array,
  { maxPixels = MAX_PIXELS }: PictureLimits = {},
): Sharp {
  return sharp(bytes, { limitInputPixels: maxPixels, failOn: "error" })
    .timeout({ seconds: SECONDS_TO_OPEN })
    .autoOrient()
    .resize(SOURCE_SIDE, SOURCE_SIDE, { fit: "inside", withoutEnlargement: true });
}

/**
 * How libvips and its decoders begin what they say about a file. `Unknown error` is what is left of a file they refused without a
 * word, such as a PNG whose header does not add up.
 */
const ABOUT_THE_FILE =
  /^(Input |Unknown error$|source: |(VipsJpeg|vipspng|\w+load_buffer|\w+2vips|heif|webp): )/;
/** The server's own failures, which may begin the same way: no memory or no time left. */
const ABOUT_THE_SERVER = /memory|alloc|timeout/i;

/** What to answer for a failure: only what the file did wrong is called unreadable, the rest goes up as it is. */
export function failureOf(error: unknown): unknown {
  const message = error instanceof Error ? error.message : "";
  if (!ABOUT_THE_FILE.test(message) || ABOUT_THE_SERVER.test(message)) return error;
  return message.includes("exceeds pixel limit")
    ? new ImageTooLargeError(error)
    : new UnreadableImageError(error);
}

let last: Promise<unknown> = Promise.resolve();

/** One picture open at a time: each takes hundreds of megabytes at its worst, and many may arrive together. */
export function reading<T>(work: () => Promise<T>): Promise<T> {
  const turn = last.then(work).catch((error: unknown) => {
    throw failureOf(error);
  });
  last = turn.catch(() => {});
  return turn;
}

/**
 * What is kept to treat again later: the same picture, without what the camera wrote about the person (place, device, time) and no
 * larger than a treatment uses.
 */
export function originalOf(bytes: Uint8Array, limits?: PictureLimits): Promise<TreatedImage> {
  return reading(async () => ({
    bytes: new Uint8Array(
      await openImage(bytes, limits).webp({ quality: 95, alphaQuality: 100 }).toBuffer(),
    ),
    contentType: "image/webp",
  }));
}

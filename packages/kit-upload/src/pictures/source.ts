// Reading what was sent: the only place that opens an image nobody has looked at yet, and the line of those that wait for it.
import { AsyncLocalStorage } from "node:async_hooks";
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
  /** The most pixels a file may open into, a positive integer (25,000,000). */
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

/** Refused here because the library takes zero for no limit at all. */
function pixelLimit({ maxPixels = MAX_PIXELS }: PictureLimits): number {
  if (!Number.isSafeInteger(maxPixels) || maxPixels <= 0)
    throw new RangeError("maxPixels must be a positive integer: leave it out for 25,000,000.");
  return maxPixels;
}

/**
 * Reads the size written in the header, so that too many pixels are refused without waiting for a turn. With `Bun.Image` and not
 * libvips, which keeps one buffer of error messages for the process: read beside a treatment, each would be told of the other.
 */
export async function checkHeader(bytes: Uint8Array, limits: PictureLimits = {}): Promise<void> {
  await new Bun.Image(bytes, { maxPixels: pixelLimit(limits) })
    .metadata()
    .catch((error: unknown) => {
      const { code = "" } = error as { code?: string };
      if (!code.startsWith("ERR_IMAGE")) throw error;
      throw code === "ERR_IMAGE_TOO_MANY_PIXELS"
        ? new ImageTooLargeError(error)
        : new UnreadableImageError(error);
    });
}

/** Upright and in sRGB: the turn and the color profile the file asks for are applied before anything looks at the pixels. */
export function openImage(bytes: Uint8Array, limits: PictureLimits = {}): Sharp {
  return sharp(bytes, { limitInputPixels: pixelLimit(limits), failOn: "error" })
    .timeout({ seconds: SECONDS_TO_OPEN })
    .autoOrient()
    .resize(SOURCE_SIDE, SOURCE_SIDE, { fit: "inside", withoutEnlargement: true });
}

/**
 * How a line of what libvips and its decoders say about a file begins. Any line counts: a color profile they cannot use is said
 * first, and what is wrong with the picture after it. `Unknown error` is what is left of a file refused without a word, such as a
 * PNG whose header does not add up.
 */
const ABOUT_THE_FILE =
  /^(Input |Unknown error$|source: |(VipsJpeg|VipsIcc|vipspng|\w+load_buffer|\w+2vips|heif|webp): |vips_colourspace: no known route)/m;
/** The server's own failures, which may begin the same way: no memory or no time left. */
const ABOUT_THE_SERVER = /memory|alloc|timeout/i;
/** What libheif calls its refusal of a hostile or damaged file, memory or not. */
const DECODER_LIMIT = /Memory allocation error: Security limit exceeded/g;

/** What to answer for a failure: only what the file did wrong is called unreadable, the rest goes up as it is. */
function failureOf(error: unknown): unknown {
  const message = error instanceof Error ? error.message : "";
  if (!ABOUT_THE_FILE.test(message)) return error;
  if (ABOUT_THE_SERVER.test(message.replace(DECODER_LIMIT, ""))) return error;
  return message.includes("exceeds pixel limit")
    ? new ImageTooLargeError(error)
    : new UnreadableImageError(error);
}

interface Line {
  last: Promise<unknown>;
  isOpen: boolean;
}

const shared: Line = { last: Promise.resolve(), isOpen: true };
/** The line of whoever holds the turn, for what is read while holding it. */
const held = new AsyncLocalStorage<Line>();

/** Runs `work` after what is already in line. Aborted before it begins, it never runs and the call rejects at once. */
function inTurn<T>(work: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  const own = held.getStore();
  const line = own?.isOpen ? own : shared;
  let job: (() => Promise<T>) | undefined = work;
  const answer = Promise.withResolvers<T>();
  const leave = () => {
    job = undefined;
    answer.reject(signal?.reason);
  };
  if (signal?.aborted) leave();
  else signal?.addEventListener("abort", leave, { once: true });
  line.last = line.last.then(() => {
    signal?.removeEventListener("abort", leave);
    return job && Promise.resolve().then(job).then(answer.resolve, answer.reject);
  });
  return answer.promise;
}

/** Holds one turn through several readings, which go one at a time among themselves: nothing else is opened between them. */
export function holdingTurn<T>(work: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  return inTurn(async () => {
    const own: Line = { last: Promise.resolve(), isOpen: true };
    try {
      return await held.run(own, work);
    } finally {
      await own.last;
      own.isOpen = false;
    }
  }, signal);
}

/** One picture open at a time: each takes hundreds of megabytes at its worst, and many may arrive together. */
export function reading<T>(work: () => Promise<T>): Promise<T> {
  return inTurn(() =>
    // What `work` throws before its first wait is told the same way.
    Promise.resolve()
      .then(work)
      .catch((error: unknown) => {
        throw failureOf(error);
      }),
  );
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

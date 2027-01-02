// The one call of a request handler: refuses what should not be opened, keeps the line short and lets go of who left.
import { checkHeader, type PictureLimits, UnreadableImageError } from "./source.ts";
import { type TreatedPicture, treatPicture, type Treatment } from "./stored.ts";

/**
 * How PNG, JPEG, WebP and GIF begin: what the screens send, and GIF. A drawing (SVG) is not among them: `readPicture` draws it
 * before sending. `detectContentType` would say the same and bring every other kind of file along.
 */
const TREATABLE = /^(89504e470d0a1a0a|ffd8ff|52494646.{8}57454250|47494638(37|39)61)/;
/** Each call in line holds its file in memory. */
const MAX_PENDING = 20;

/** Too many pictures are in line already: nothing is wrong with this one, send it again in a while. */
export class PictureQueueFullError extends Error {
  constructor() {
    super("Too many pictures are waiting to be treated.");
    this.name = "PictureQueueFullError";
  }
}

export interface PreparePictureOptions extends PictureLimits {
  /** Aborted before the turn comes, the call rejects with its reason and nothing is treated. A treatment begun goes to the end. */
  signal?: AbortSignal;
  /** How many calls may be in line in this process, the one being treated included (20). */
  maxPending?: number;
}

let pending = 0;
let line: Promise<unknown> = Promise.resolve();

/** Runs `work` after what is already in line, unless the signal is aborted first: then it leaves at once, with its file. */
function inTurn<T>(work: () => Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  let job: (() => Promise<T>) | undefined = work;
  const answer = Promise.withResolvers<T>();
  const leave = () => {
    job = undefined;
    answer.reject(signal?.reason);
  };
  if (signal?.aborted) leave();
  else signal?.addEventListener("abort", leave, { once: true });
  line = line.then(() => {
    signal?.removeEventListener("abort", leave);
    return job?.().then(answer.resolve, answer.reject);
  });
  return answer.promise;
}

/**
 * Makes what a request sent ready to keep: `treated` to show and `original` to treat again. Before anything is treated it rejects
 * with `UnreadableImageError` for what is not a PNG, JPEG, WebP or GIF, with `ImageTooLargeError` for too many pixels and with
 * `PictureQueueFullError` when the line is full. Anything else it rejects with is a failure of the server, not of the file.
 */
export async function preparePicture(
  sent: Uint8Array,
  treat: Treatment,
  { signal, maxPending = MAX_PENDING, maxPixels }: PreparePictureOptions = {},
): Promise<TreatedPicture> {
  signal?.throwIfAborted();
  const beginning = Buffer.from(sent.subarray(0, 12)).toString("hex");
  if (!TREATABLE.test(beginning)) throw new UnreadableImageError();
  if (pending >= maxPending) throw new PictureQueueFullError();
  pending += 1;
  try {
    await checkHeader(sent, { maxPixels });
    return await inTurn(() => treatPicture(sent, treat, { maxPixels }), signal);
  } finally {
    pending -= 1;
  }
}

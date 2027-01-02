// Reads a picture chosen on this device, so that nobody has to convert or shrink one first. No server code here.
import { SOURCE_SIDE } from "./limits.ts";

/** How the files the treatment opens by itself begin: PNG, JPEG and WebP. The name of a file may lie; anything else is drawn again. */
const SENT_AS_IT_IS = /^(89504e470d0a1a0a|ffd8ff|52494646.{8}57454250)/;
const DEFAULT_MAX_BYTES = 5 * 1024 * 1024;
/** A file up to this is never drawn again for its weight. */
const LIGHT_BYTES = 200 * 1024;
/** Past this many bytes a pixel a file is heavy for its size: a photo saved as PNG, a JPEG at full quality. A drawing is far below. */
const HEAVY_PER_PIXEL = 0.3;
/** For what the camera had already compressed: after the treatment, a higher one looks the same. */
const PHOTO_QUALITY = 0.85;
/** For what had lost nothing until here. */
const LOSSY_QUALITY = 0.92;
/** What is still too heavy is drawn again, smaller each time, down to this. */
const SHORTEST_TRY = 256;
/** A drawing made of lines has no size of its own. */
const VECTOR_SIDE = 1024;
/** Below this the picture is stretched wherever it shows large. */
const SMALL_SIDE = 160;
/** A width or height a drawing states by itself: a number, with or without a unit, and not a share of the page. */
const OWN_LENGTH = /^\s*\+?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?\s*(px|pt|pc|cm|mm|in|q|em|ex|rem)?\s*$/i;

export interface PictureRead {
  /** Ready to send: PNG, JPEG or WebP, whatever the chosen file was. */
  file: File;
  /** Too few pixels to look sharp: worth saying, not worth refusing. */
  isSmall: boolean;
}

/** The browser cannot show this file: not a picture, damaged, or of a kind it does not know. */
export class UnreadablePictureError extends Error {
  override name = "UnreadablePictureError";
  constructor() {
    super("The browser cannot open this picture.");
  }
}

async function beginningOf(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** A JPEG in the four colors of print: the server turns them into those of a screen better than a browser does. */
async function isForPrint(file: File): Promise<boolean> {
  const view = new DataView(await file.arrayBuffer());
  if (view.byteLength < 4 || view.getUint16(0) !== 0xffd8) return false;
  // Each part says its own length; the one that says the size of the picture (SOF) says how many colors there are.
  for (let at = 2; at + 10 <= view.byteLength; at += 2 + view.getUint16(at + 2)) {
    const marker = view.getUint16(at);
    if (marker >= 0xffc0 && marker <= 0xffcf && ![0xffc4, 0xffc8, 0xffcc].includes(marker))
      return view.getUint8(at + 9) === 4;
    if (marker < 0xffc0 || marker === 0xffda) return false;
  }
  return false;
}

/** The text of a drawing, in the encoding it says it is in: old drawing programs do not write UTF-8. */
async function textOf(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const [first, second] = bytes;
  const marked =
    first === 0xff && second === 0xfe
      ? "utf-16le"
      : first === 0xfe && second === 0xff
        ? "utf-16be"
        : undefined;
  const beginning = new TextDecoder().decode(bytes.subarray(0, 200));
  const declared = /^<\?xml[^>]*?encoding\s*=\s*["']([\w-]+)["']/.exec(beginning)?.[1];
  return new TextDecoder(marked ?? declared).decode(bytes);
}

/**
 * Firefox draws squeezed an SVG that has no size of its own, so one with only a viewBox is given the size of its proportions.
 * Anything else, a drawing that cannot be parsed included, goes as it is.
 */
async function withOwnSize(file: File): Promise<Blob> {
  if (file.type !== "image/svg+xml") return file;
  const parsed = new DOMParser().parseFromString(await textOf(file), file.type);
  const root = parsed.documentElement;
  const isSized = ["width", "height"].every((side) =>
    OWN_LENGTH.test(root.getAttribute(side) ?? ""),
  );
  const box = root
    .getAttribute("viewBox")
    ?.trim()
    .split(/[\s,]+/)
    .map(Number);
  const [, , across = 0, down = 0] = box ?? [];
  // `1e400` is read as infinite, which has no proportions.
  const isMeasured = [across, down].every((length) => length > 0 && length < Infinity);
  if (isSized || !isMeasured || parsed.querySelector("parsererror")) return file;
  const scale = VECTOR_SIDE / Math.max(across, down);
  root.setAttribute("width", String(Math.max(1, Math.round(across * scale))));
  root.setAttribute("height", String(Math.max(1, Math.round(down * scale))));
  return new Blob([new XMLSerializer().serializeToString(root)], { type: file.type });
}

const isHeavy = (blob: Blob, { width, height }: { width: number; height: number }) =>
  blob.size > Math.max(LIGHT_BYTES, width * height * HEAVY_PER_PIXEL);

/** A browser that cannot write the type asked for answers PNG: read the type of what comes back. */
async function encoded(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> {
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));
  if (!blob) throw new UnreadablePictureError();
  return blob;
}

function isOpaque(context: CanvasRenderingContext2D): boolean {
  const { data } = context.getImageData(0, 0, context.canvas.width, context.canvas.height);
  for (let at = 3; at < data.length; at += 4) if (data[at] !== 255) return false;
  return true;
}

/**
 * A photo goes as JPEG. Anything else goes exact, as PNG, unless that is heavy, as a photo saved as PNG is: then it is
 * compressed, as WebP or, without transparency to lose, as JPEG.
 */
async function drawn(image: HTMLImageElement, side: number, isPhoto: boolean): Promise<Blob> {
  const scale = side / Math.max(image.naturalWidth, image.naturalHeight);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  const context = canvas.getContext("2d");
  if (!context) throw new UnreadablePictureError();
  context.imageSmoothingQuality = "high";
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  if (isPhoto) return encoded(canvas, "image/jpeg", PHOTO_QUALITY);
  const exact = await encoded(canvas, "image/png");
  if (!isHeavy(exact, canvas)) return exact;
  let smaller = await encoded(canvas, "image/webp", LOSSY_QUALITY);
  if (smaller.type !== "image/webp" && isOpaque(context))
    smaller = await encoded(canvas, "image/jpeg", LOSSY_QUALITY);
  return smaller.size < exact.size ? smaller : exact;
}

/**
 * Reads a picture of any kind the browser opens and answers a file the server can treat, no larger nor heavier than it needs.
 * SVG, HEIC and AVIF are included where the browser can. The chosen file itself is answered when it already is light and of a size
 * the treatment uses; otherwise it is drawn again, smaller until it fits `maxBytes` (5 MiB), down to 256 pixels a side. Throws
 * `UnreadablePictureError` for what the browser cannot open.
 */
export async function readPicture(
  file: File,
  { maxBytes = DEFAULT_MAX_BYTES }: { maxBytes?: number } = {},
): Promise<PictureRead> {
  // A file that cannot even be read is left for the image to refuse.
  const address = URL.createObjectURL(await withOwnSize(file).catch(() => file));
  try {
    const image = new Image();
    image.src = address;
    await image.decode().catch(() => {
      throw new UnreadablePictureError();
    });
    const longest = Math.max(image.naturalWidth, image.naturalHeight);
    if (longest === 0) throw new UnreadablePictureError();
    const isVector = file.type === "image/svg+xml";
    const isSmall = !isVector && longest < SMALL_SIDE;
    const beginning = await beginningOf(file);
    const isUsable =
      SENT_AS_IT_IS.test(beginning) && file.size <= maxBytes && longest <= SOURCE_SIDE;
    const size = { width: image.naturalWidth, height: image.naturalHeight };
    if (isUsable && (!isHeavy(file, size) || (await isForPrint(file)))) return { file, isSmall };
    // A photo has no see-through parts to lose. Told by its bytes: a PNG called JPEG would lose its own.
    const isPhoto = beginning.startsWith("ffd8ff") || /^image\/hei[cf]$/.test(file.type);
    let side = isVector ? VECTOR_SIDE : Math.min(longest, SOURCE_SIDE);
    let picture = await drawn(image, side, isPhoto);
    if (isUsable && picture.size >= file.size) return { file, isSmall };
    while (picture.size > maxBytes && side > SHORTEST_TRY) {
      side = Math.max(SHORTEST_TRY, Math.round(side / 2));
      picture = await drawn(image, side, isPhoto);
    }
    const { type } = picture;
    const extension = type === "image/jpeg" ? "jpg" : type.slice("image/".length);
    const name = `${file.name.replace(/\.[^.]*$/, "")}.${extension}`;
    return { file: new File([picture], name, { type }), isSmall };
  } finally {
    URL.revokeObjectURL(address);
  }
}

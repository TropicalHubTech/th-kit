// Reads a picture chosen on this device, so that nobody has to convert or shrink one first. No server code here.

/** How the files the treatment opens by itself begin: PNG, JPEG and WebP. The name of a file may lie; anything else is drawn again. */
const SENT_AS_IT_IS = /^(89504e470d0a1a0a|ffd8ff|52494646.{8}57454250)/;
const DEFAULT_MAX_BYTES = 5 * 1024 * 1024;
/** No treatment uses more than this; a photo straight from a camera has several times it. */
const LONGEST_SIDE = 2048;
/** What is still too heavy is drawn again, smaller each time, down to this. */
const SHORTEST_TRY = 256;
/** A drawing made of lines has no size of its own. */
const VECTOR_SIDE = 1024;
/** Below this the picture is stretched wherever it shows large. */
const SMALL_SIDE = 160;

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

async function drawn(image: HTMLImageElement, side: number, type: string): Promise<Blob> {
  const scale = side / Math.max(image.naturalWidth, image.naturalHeight);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  const context = canvas.getContext("2d");
  if (!context) throw new UnreadablePictureError();
  context.imageSmoothingQuality = "high";
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.92));
  if (!blob) throw new UnreadablePictureError();
  return blob;
}

/**
 * Reads a picture of any kind and size the browser can open, SVG, HEIC and AVIF included where it can, and answers a file the server
 * can treat, of at most `maxBytes` (5 MiB). Throws `UnreadablePictureError` for what the browser cannot open.
 */
export async function readPicture(
  file: File,
  { maxBytes = DEFAULT_MAX_BYTES }: { maxBytes?: number } = {},
): Promise<PictureRead> {
  const address = URL.createObjectURL(file);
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
    const isKnown = SENT_AS_IT_IS.test(await beginningOf(file));
    if (isKnown && file.size <= maxBytes && longest <= LONGEST_SIDE) return { file, isSmall };
    // A photo has no see-through parts to lose.
    const type = /^image\/(jpeg|hei[cf])$/.test(file.type) ? "image/jpeg" : "image/png";
    let side = isVector ? VECTOR_SIDE : Math.min(longest, LONGEST_SIDE);
    let picture = await drawn(image, side, type);
    while (picture.size > maxBytes && side > SHORTEST_TRY) {
      side = Math.max(SHORTEST_TRY, Math.round(side / 2));
      picture = await drawn(image, side, type);
    }
    const name = `${file.name.replace(/\.[^.]*$/, "")}.${type === "image/jpeg" ? "jpg" : "png"}`;
    return { file: new File([picture], name, { type }), isSmall };
  } finally {
    URL.revokeObjectURL(address);
  }
}

/** The most the API takes: the same number it checks, so move it to the package both sides share. */
const MAX_PHOTO_BYTES = 5 * 1024 * 1024;

/** How the files the API opens by itself begin: PNG, JPEG and WebP. The name of a file may lie; anything else is drawn again. */
const SENT_AS_IT_IS = /^(89504e470d0a1a0a|ffd8ff|52494646.{8}57454250)/;
/** No treatment uses more than this; a photo straight from a camera has several times it. */
const LONGEST_SIDE = 2048;
/** At this side the heaviest picture fits what the API takes. */
const SURE_SIDE = 1024;
/** Below this the picture is stretched wherever it shows large. */
const SMALL_SIDE = 160;

export interface PhotoRead {
  /** The picture as a data URL the API takes, whatever the file was. */
  dataUrl: string;
  /** Too few pixels to look sharp: worth saying, not worth refusing. */
  isSmall: boolean;
}

/** The browser cannot show this file: not a picture, damaged, or of a kind it does not know. */
export class UnreadablePhotoError extends Error {
  constructor() {
    super("The browser cannot open this picture.");
    this.name = "UnreadablePhotoError";
  }
}

const dataUrlOf = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new UnreadablePhotoError());
    reader.readAsDataURL(blob);
  });

async function beginningOf(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function drawn(image: HTMLImageElement, scale: number, type: string): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  const context = canvas.getContext("2d");
  if (!context) throw new UnreadablePhotoError();
  context.imageSmoothingQuality = "high";
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.92));
  if (!blob) throw new UnreadablePhotoError();
  return blob;
}

/**
 * Reads a picture chosen on this device, so that nobody has to convert or shrink one first: any kind and size the browser can
 * open. Throws `UnreadablePhotoError` for what it cannot.
 */
export async function readPhoto(file: File): Promise<PhotoRead> {
  const address = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = address;
    await image.decode().catch(() => {
      throw new UnreadablePhotoError();
    });
    const longest = Math.max(image.naturalWidth, image.naturalHeight);
    if (longest === 0) throw new UnreadablePhotoError();
    const isVector = file.type === "image/svg+xml";
    const isSmall = !isVector && longest < SMALL_SIDE;
    if (
      SENT_AS_IT_IS.test(await beginningOf(file)) &&
      file.size <= MAX_PHOTO_BYTES &&
      longest <= LONGEST_SIDE
    )
      return { dataUrl: await dataUrlOf(file), isSmall };
    // A drawing made of lines has no size of its own, so it is drawn large. A photo has no see-through parts to lose.
    const type = /^image\/(jpeg|hei[cf])$/.test(file.type) ? "image/jpeg" : "image/png";
    const scale = isVector ? SURE_SIDE / longest : Math.min(1, LONGEST_SIDE / longest);
    let picture = await drawn(image, scale, type);
    if (picture.size > MAX_PHOTO_BYTES)
      picture = await drawn(image, Math.min(1, SURE_SIDE / longest), type);
    return { dataUrl: await dataUrlOf(picture), isSmall };
  } finally {
    URL.revokeObjectURL(address);
  }
}

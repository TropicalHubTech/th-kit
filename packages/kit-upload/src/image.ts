/** A small file can open into a picture of gigabytes: past this many pixels it is refused before any memory is taken. */
const MAX_PIXELS = 50_000_000;
const MAX_BYTES = 30 * 1024 * 1024;

export interface DrawnImage {
  bytes: Uint8Array;
  width: number;
  height: number;
  contentType: "image/webp";
}

/**
 * Draws a picture again, inside a box and never larger than it was, as WebP. What a phone writes in a photo, such as where it was
 * taken, does not come along. Null when it is not a picture, does not open, or is too large to draw.
 */
export async function drawImage(
  source: Blob | Uint8Array,
  options: { box: number; quality?: number; maxPixels?: number },
): Promise<DrawnImage | null> {
  const size = source instanceof Uint8Array ? source.byteLength : source.size;
  if (size === 0 || size > MAX_BYTES) return null;
  const input = source instanceof Uint8Array ? source : new Uint8Array(await source.arrayBuffer());
  try {
    const bytes = await new Bun.Image(input, { maxPixels: options.maxPixels ?? MAX_PIXELS })
      .resize(options.box, options.box, { fit: "inside", withoutEnlargement: true })
      .webp({ quality: options.quality ?? 82 })
      .bytes();
    const { width, height } = await new Bun.Image(bytes).metadata();
    return { bytes, width, height, contentType: "image/webp" };
  } catch (error) {
    if ((error as { code?: string }).code?.startsWith("ERR_IMAGE")) return null;
    throw error;
  }
}

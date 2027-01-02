// The photo of a person: a square around the face, with room for the hair and the shoulders. Nothing about the person is
// retouched.
import sharp from "sharp";
import { findFace } from "./face.ts";
import { type Box, fullBox, type Raster, withoutBlackBars } from "./raster.ts";
import {
  openImage,
  type PictureLimits,
  reading,
  TREATED_SIDE,
  type TreatedImage,
} from "./source.ts";

/** Behind a cut-out person. */
const BACKDROP = "#e8eaed";
/** The side of the square, in faces, and how far down it the middle of the face is. */
const FACES_PER_SIDE = 3;
const FACE_LINE = 0.47;
/** The least of a photo kept around the face, in faces: when its bars go, or when it is close to an edge. */
const FEWEST_FACES = 2.4;
/** A face is looked for in a copy no larger than this. */
const SEARCH_SIDE = 480;
/** A closer crop than this would show its pixels. */
const SMALLEST_CROP = 160;

export function treatPortrait(bytes: Uint8Array, limits?: PictureLimits): Promise<TreatedImage> {
  return reading(async () => {
    const { data, info } = await openImage(bytes, limits)
      .flatten({ background: BACKDROP })
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const raster = { data, width: info.width, height: info.height };
    const crop = await cropOf(raster);
    const side = Math.min(TREATED_SIDE, crop.width);
    const treated = await pixelsOf(raster)
      .extract(crop)
      .removeAlpha()
      .resize(side, side)
      .webp({ quality: 88, smartSubsample: true })
      .toBuffer();
    return { bytes: new Uint8Array(treated), contentType: "image/webp" };
  });
}

const pixelsOf = ({ data, width, height }: Raster) =>
  sharp(data, { raw: { width, height, channels: 4 } });

const within = (value: number, least: number, most: number) =>
  Math.min(Math.max(value, least), Math.max(least, most));

/** Close to an edge, a tighter square still has the face in its middle. */
function sideAround(face: { x: number; size: number }, box: Box): number {
  const centred = 2 * Math.min(face.x - box.left, box.left + box.width - face.x);
  const side = within(centred, face.size * FEWEST_FACES, face.size * FACES_PER_SIDE);
  return Math.max(SMALLEST_CROP, side);
}

async function cropOf(raster: Raster): Promise<Box> {
  const whole = fullBox(raster);
  // Looked for in the whole photo: what surrounds a face is never judged before the face is found.
  const search = await pixelsOf(raster)
    .removeAlpha()
    .resize(SEARCH_SIDE, SEARCH_SIDE, { fit: "inside", withoutEnlargement: true })
    .grayscale()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const found = await findFace(search.data, search.info.width, search.info.height);
  const scale = whole.width / search.info.width;
  const face = found && { x: found.x * scale, y: found.y * scale, size: found.size * scale };
  const between = withoutBlackBars(raster, whole);
  // Bars go only when what is between them still holds the face with some room: a dark studio is not a bar.
  const least = (face?.size ?? 0) * FEWEST_FACES;
  const box = Math.min(between.width, between.height) >= least ? between : whole;
  const shorter = Math.min(box.width, box.height);
  const side = Math.round(face ? Math.min(shorter, sideAround(face, box)) : shorter);
  // Without a face to follow, the middle; in an upright photo a little under the top, where a head is.
  const left = face ? face.x - side / 2 : box.left + (box.width - side) / 2;
  const top = face ? face.y - side * FACE_LINE : box.top + (box.height - side) * 0.15;
  return {
    left: Math.round(within(left, box.left, box.left + box.width - side)),
    top: Math.round(within(top, box.top, box.top + box.height - side)),
    width: side,
    height: side,
  };
}

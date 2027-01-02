// The picture of a company: its logo, whole and as it was drawn, centered on a square tile. What is left over around it goes, the
// tile takes the color the logo already stands on, and a logo on nothing gets the ground it reads best on. The drawing is never
// cut, stretched nor recolored.
import sharp, { type Sharp } from "sharp";
import {
  type Border,
  type Box,
  borderShare,
  CLEAR_ALPHA,
  DISTINCT,
  distance,
  drawingBox,
  fullBox,
  type Ground,
  groundShare,
  isSameGround,
  type Raster,
  readBorder,
} from "./raster.ts";
import {
  openImage,
  type PictureLimits,
  reading,
  TREATED_SIDE,
  type TreatedImage,
} from "./source.ts";

type Color = Exclude<Ground, "clear">;

const WHITE: Color = [255, 255, 255];
const INK: Color = [22, 24, 29];
/** Where both white and black show: for a logo that has the two on its outline. */
const SLATE: Color = [118, 126, 138];

/** Beside white and beside a color, it is neither. */
const MIST: Color = [222, 226, 231];

/** How much of the tile a square drawing takes; a solid badge carries its own margin, so it takes more. */
const DRAWING_SHARE = 0.7;
const BADGE_SHARE = 0.78;
/** The most a wide or a tall one takes of its longer side. */
const LONGEST_SHARE = 0.84;
/** A drawing that fills this much of its box is a badge: a disc fills 78%. */
const BADGE_FILL = 0.74;
/** Compression soils color in squares of sixteen pixels. */
const HALO = 16;
/** No smaller than this, however small the file: the screens would stretch it worse. */
const SMALLEST_SIDE = 256;
/** How many times the weight of the compressed version the exact one may have. */
const EXACT_WEIGHT = 1.5;

const area = ({ width, height }: Box) => width * height;
/** How far from white still reads as a white page. */
const WHITE_REACH = 13;
const isWhite = (color: Color) => color.every((channel) => channel >= 255 - WHITE_REACH);

interface Plan {
  raster: Raster;
  box: Box;
  border: Pick<Border, "ground" | "tolerance">;
}

/** A pixel, and where its bytes start. */
interface Place {
  x: number;
  y: number;
  at: number;
}

/** `border` is null for a picture that goes to its own edges. */
type FullPlan = Omit<Plan, "border"> & { border: Plan["border"] | null };

export function treatLogo(bytes: Uint8Array, limits?: PictureLimits): Promise<TreatedImage> {
  return reading(async () => {
    const { data, info } = await openImage(bytes, limits)
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const raster: Raster = { data, width: info.width, height: info.height };
    const { border, ...plan } = planOf(raster);
    return encode(border ? await onTile({ ...plan, border }) : await onItsOwnEdges(plan));
  });
}

const CLEAR: Plan["border"] = { ground: "clear", tolerance: CLEAR_ALPHA };
const isAlmostSquare = ({ width, height }: Box) => width > height * 0.87 && width < height * 1.15;

const reachesEdge = (inner: Box, outer: Box) =>
  inner.left === outer.left ||
  inner.top === outer.top ||
  inner.left + inner.width === outer.left + outer.width ||
  inner.top + inner.height === outer.top + outer.height;

/** Where the drawing is and what it stands on; no `border` when it fills the whole picture and there is no flat ground to extend. */
function planOf(raster: Raster): FullPlan {
  const whole = fullBox(raster);
  const corner = cornerGround(raster, whole);
  const isClear = (at: number) => (raster.data[at + 3] as number) < CLEAR_ALPHA;
  // A picture with nothing at its edges was cut out: whatever is drawn there is the logo, never its ground.
  if (corner === "clear" || borderShare(raster, whole, isClear) > 0.03) {
    const drawing = drawingBox(raster, whole, CLEAR);
    if (!drawing) return { raster, box: whole, border: null };
    return (
      tileInside(raster, drawing, CLEAR) ??
      iconToItsEdges(raster, drawing, CLEAR) ?? { raster, box: drawing, border: CLEAR }
    );
  }
  const border = readBorder(raster, whole);
  // The picture is the tile itself, with rounded corners.
  const outer = corner && { ground: corner, tolerance: border.tolerance };
  const tile = outer && (tileInside(raster, whole, outer) ?? iconToItsEdges(raster, whole, outer));
  return tile ?? opaquePlan(raster, whole, border);
}

function opaquePlan(raster: Raster, whole: Box, border: Border): FullPlan {
  const isWhole = { raster, box: whole, border: null };
  const { ground } = border;
  if (ground === "clear") return isWhole;
  const hasWhitePage = isWhite(ground);
  const isFlat = border.share >= (hasWhitePage ? 0.3 : 0.55) && border.blurred <= 0.06;
  const drawing = isFlat ? drawingBox(raster, whole, border) : null;
  const touches = !!drawing && reachesEdge(drawing, whole);
  if (!hasWhitePage) {
    const white = borderShare(raster, whole, (at) => distance(raster, at, WHITE) <= WHITE_REACH);
    if (white >= (touches ? 0.02 : 0.08)) return twoToned(raster, whole, border, white);
    // An icon whose drawing runs into the edge of its own colored square is complete as it is.
    if (touches && isAlmostSquare(whole)) return isWhole;
  } else if (touches && border.share < 0.8 && groundShare(raster, whole, border) < 0.5)
    return twoToned(raster, whole, border, border.share);
  // A thin frame at the very edge is part of the drawing, not its ground.
  if (!drawing || groundShare(raster, whole, border) < 0.12) return isWhole;
  return (
    tileInside(raster, drawing, border) ??
    soiledTile(raster, drawing, border) ?? { raster, box: drawing, border }
  );
}

/**
 * A tile whose file was compressed: the page around it carries a halo, and its own edge is a mix of the two colors. It is read
 * from past both.
 */
function soiledTile(raster: Raster, drawing: Box, border: Border): FullPlan | null {
  const tile = drawingBox(raster, drawing, { ground: border.ground, tolerance: DISTINCT });
  if (!tile || drawing.width - tile.width > HALO * 2 || drawing.height - tile.height > HALO * 2)
    return null;
  const soiled = Math.min(HALO / 2, Math.ceil(Math.min(tile.width, tile.height) * 0.06));
  const clean = {
    left: tile.left + soiled,
    top: tile.top + soiled,
    width: tile.width - soiled * 2,
    height: tile.height - soiled * 2,
  };
  return clean.width > 0 && clean.height > 0 ? tileInside(raster, clean, border) : null;
}

/**
 * Color and white share the edge: a drawing cropped to its limits, or an icon whose drawing runs off its square. Which of the two
 * is the ground cannot be told by the edge, and the wrong answer swallows the drawing.
 */
function twoToned(raster: Raster, whole: Box, { tolerance }: Border, white: number): FullPlan {
  if (isAlmostSquare(whole) && white < 0.25) return { raster, box: whole, border: null };
  const page = { ground: WHITE, tolerance };
  const drawing = drawingBox(raster, whole, page);
  if (drawing && groundShare(raster, whole, page) >= 0.5)
    return { raster, box: drawing, border: page };
  // More color than white: white letters on it, or a dense mark. Kept whole on a tile that is neither.
  return { raster, box: whole, border: { ground: MIST, tolerance: 0 } };
}

/** What the four corners have in common; null when they differ. */
function cornerGround(raster: Raster, box: Box): Ground | null {
  const right = box.left + box.width - 1;
  const bottom = box.top + box.height - 1;
  const [first, ...others] = [
    [box.left, box.top],
    [right, box.top],
    [box.left, bottom],
    [right, bottom],
  ].map(
    ([left, top]) =>
      readBorder(raster, { left: left as number, top: top as number, width: 1, height: 1 }).ground,
  );
  return first && others.every((ground) => isSameGround(ground, first)) ? first : null;
}

/**
 * A logo that came as a colored tile with margins around it (a white page, see-through rounded corners): the tile's color is the
 * ground, and it goes to the edges. A ring or a frame, which has the outer ground inside it too, is a drawing and stays as it is.
 */
function tileInside(raster: Raster, tile: Box, outer: Plan["border"]): FullPlan | null {
  const border = readBorder(raster, tile, 0.25);
  const { ground } = border;
  if (border.share < 0.97 || ground === "clear" || isSameGround(ground, outer.ground)) return null;
  if (groundShare(raster, tile, border) < 0.12) return null;
  const filled = { ...raster, data: new Uint8Array(raster.data) };
  const corners = cornerPixels(raster, tile, outer, ground);
  for (const { at } of corners) filled.data.set([...ground, 255], at);
  clearHalo(filled, tile, corners, ground);
  const drawing = drawingBox(filled, tile, border);
  if (!drawing) return null;
  const inner = readBorder(filled, drawing, 0.25);
  if (inner.share >= 0.97 && isSameGround(inner.ground, outer.ground)) return null;
  // What runs off an icon stays where it was: brought to the middle, it would float.
  if (reachesEdge(drawing, tile) && isAlmostSquare(tile))
    return { raster: filled, box: tile, border: null };
  return { raster: filled, box: drawing, border };
}

/** Past the softened edge of a corner, what compression or a resize left beside it: nearly the ground, made exactly it. */
function clearHalo(filled: Raster, tile: Box, corners: Place[], ground: Color) {
  const right = tile.left + tile.width;
  const bottom = tile.top + tile.height;
  const isSoiled = (x: number, y: number) => {
    if (x < tile.left || y < tile.top || x >= right || y >= bottom) return false;
    const far = distance(filled, (y * filled.width + x) * 4, ground);
    return far > 0 && far <= DISTINCT;
  };
  const edge = corners.filter(
    ({ x, y }) =>
      isSoiled(x + 1, y) || isSoiled(x - 1, y) || isSoiled(x, y + 1) || isSoiled(x, y - 1),
  );
  for (const { x, y, at } of around(edge, filled, tile, HALO))
    if (isSoiled(x, y)) filled.data.set([...ground, 255], at);
}

/** Every pixel of the tile no more than `reach` across and down from one of these. */
function around(places: Place[], { width }: Raster, tile: Box, reach: number): Place[] {
  if (places.length === 0) return [];
  // Across first, then down what that marked: a few passes over the tile, however many the places are.
  const spread = (from: Uint8Array, isDown: boolean): Uint8Array => {
    const to = new Uint8Array(from.length);
    const [lines, length] = isDown ? [tile.width, tile.height] : [tile.height, tile.width];
    const placeOf = (line: number, index: number) =>
      isDown ? index * tile.width + line : line * tile.width + index;
    for (let line = 0; line < lines; line += 1) {
      let until = -1;
      for (let index = 0; index < length + reach; index += 1) {
        if (index < length && from[placeOf(line, index)]) until = index + 2 * reach;
        if (index >= reach && index <= until) to[placeOf(line, index - reach)] = 1;
      }
    }
    return to;
  };
  const marked = new Uint8Array(tile.width * tile.height);
  for (const { x, y } of places) marked[(y - tile.top) * tile.width + x - tile.left] = 1;
  const near = spread(spread(marked, false), true);
  const found: Place[] = [];
  for (let index = 0; index < near.length; index += 1) {
    if (!near[index]) continue;
    const x = tile.left + (index % tile.width);
    const y = tile.top + Math.floor(index / tile.width);
    found.push({ x, y, at: (y * width + x) * 4 });
  }
  return found;
}

/**
 * An icon of many colors with rounded corners, see-through or on a page: the colors beside them are carried in, and the screens
 * round it. One that is mostly see-through is a frame, and a frame is a drawing.
 */
function iconToItsEdges(raster: Raster, icon: Box, outer: Plan["border"]): FullPlan | null {
  const { data, width } = raster;
  const isClear = outer.ground === "clear";
  const isDrawn = (at: number) =>
    isClear
      ? (data[at + 3] as number) >= 250
      : distance(raster, at, outer.ground) > outer.tolerance * 2;
  if (!isAlmostSquare(icon) || borderShare(raster, icon, isDrawn, 0.25) < 0.99) return null;
  if (isClear && groundShare(raster, icon, outer) > 0.3) return null;
  const corners = cornerPixels(raster, icon, outer, null);
  if (corners.length === 0 || corners.length > area(icon) * 0.1) return null;
  const filled = new Uint8Array(data);
  const middleX = icon.left + icon.width / 2;
  const middleY = icon.top + icon.height / 2;
  const fromMiddle = ({ x, y }: Place) => Math.hypot(middleX - x, middleY - y);
  // On a page the edge of the corner is soiled by it, so the color is taken from a little further in.
  const toFill = isClear ? corners : around(corners, raster, icon, 3);
  // From the inside out: each pixel takes what the one before it, towards the middle, already has.
  for (const place of toFill.toSorted((a, b) => fromMiddle(a) - fromMiddle(b))) {
    const length = fromMiddle(place);
    const besideX = Math.round(place.x + (middleX - place.x) / length);
    const besideY = Math.round(place.y + (middleY - place.y) / length);
    const from = (besideY * width + besideX) * 4;
    filled.copyWithin(place.at, from, from + 4);
  }
  return { raster: { ...raster, data: filled }, box: icon, border: null };
}

/**
 * What the rounded corners of a tile let through: the outer ground reached from each corner, with the softened edge between it and
 * the tile's color. Anything drawn there stops it.
 */
function cornerPixels(
  raster: Raster,
  tile: Box,
  outer: Plan["border"],
  inner: Color | null,
): Place[] {
  const { data, width } = raster;
  const reachX = Math.floor(tile.width * 0.3);
  const reachY = Math.floor(tile.height * 0.3);
  const isOutside = (at: number): boolean => {
    if (outer.ground === "clear") return (data[at + 3] as number) < 250;
    if (distance(raster, at, outer.ground) <= outer.tolerance * 2) return true;
    return inner !== null && isBetween(data, at, outer.ground, inner);
  };
  const found: Place[] = [];
  const seen = new Uint8Array(reachX * reachY);
  for (const [isRight, isBottom] of [
    [false, false],
    [true, false],
    [false, true],
    [true, true],
  ] as const) {
    seen.fill(0);
    const pending: [number, number][] = [[0, 0]];
    for (let next = pending.pop(); next; next = pending.pop()) {
      const [fromX, fromY] = next;
      if (fromX < 0 || fromY < 0 || fromX >= reachX || fromY >= reachY) continue;
      if (seen[fromY * reachX + fromX]) continue;
      seen[fromY * reachX + fromX] = 1;
      const x = isRight ? tile.left + tile.width - 1 - fromX : tile.left + fromX;
      const y = isBottom ? tile.top + tile.height - 1 - fromY : tile.top + fromY;
      const at = (y * width + x) * 4;
      if (!isOutside(at)) continue;
      found.push({ x, y, at });
      pending.push([fromX + 1, fromY], [fromX - 1, fromY], [fromX, fromY + 1], [fromX, fromY - 1]);
    }
  }
  return found;
}

/** Whether a pixel is a mix of two colors, short of being the second: what softens the edge between them. */
function isBetween(data: Uint8Array, at: number, one: Color, other: Color): boolean {
  const span = one.map((channel, index) => (other[index] as number) - channel);
  const pixel = one.map((channel, index) => (data[at + index] as number) - channel);
  const dot = (a: number[], b: number[]) =>
    a.reduce((sum, value, i) => sum + value * (b[i] as number), 0);
  const share = dot(pixel, span) / Math.max(1, dot(span, span));
  if (share < 0 || share > 0.95) return false;
  return pixel.every((value, index) => Math.abs(value - share * (span[index] as number)) <= 40);
}

/** The drawing centered on a square of its own ground. */
async function onTile({ raster, box, border }: Plan): Promise<Sharp> {
  const ground =
    border.ground === "clear"
      ? readableGround(raster, box)
      : isWhite(border.ground)
        ? WHITE
        : border.ground;
  const drawing = cutOut(raster, box, border, ground);
  const filled = 1 - groundShare(raster, box, border);
  const ratio = box.width / box.height;
  const base = filled >= BADGE_FILL && ratio > 0.8 && ratio < 1.25 ? BADGE_SHARE : DRAWING_SHARE;
  // Wide and tall drawings are matched by area, not by side, so every logo weighs the same beside the others.
  const longer = Math.min(LONGEST_SHARE, base * Math.sqrt(Math.max(ratio, 1 / ratio)));
  const longest = Math.max(box.width, box.height);
  const side = Math.min(TREATED_SIDE, Math.max(SMALLEST_SIDE, Math.round(longest / longer)));
  const scale = (side * longer) / longest;
  const width = Math.max(1, Math.round(box.width * scale));
  const height = Math.max(1, Math.round(box.height * scale));
  const placed = await sharp(drawing, {
    raw: { width: box.width, height: box.height, channels: 4 },
  })
    .resize(width, height, { fit: "fill", kernel: "lanczos3" })
    .png()
    .toBuffer();
  const [r, g, b] = ground;
  return sharp({ create: { width: side, height: side, channels: 3, background: { r, g, b } } })
    .composite([
      {
        input: placed,
        left: Math.round((side - width) / 2),
        top: Math.round((side - height) / 2),
      },
    ])
    .removeAlpha();
}

/**
 * The pixels of the box, with what is nearly the ground made exactly it: no seam and no smudge where the tile goes on. What was cut
 * out of a colored tile (a letter that is a hole) shows a color it can be read in, not the tile's own.
 */
function cutOut(raster: Raster, box: Box, border: Plan["border"], ground: Color): Uint8Array {
  const out = new Uint8Array(box.width * box.height * 4);
  const { tolerance } = border;
  const behind = luminance(...ground) > 0.4 ? INK : WHITE;
  for (let y = 0; y < box.height; y += 1)
    for (let x = 0; x < box.width; x += 1) {
      const from = ((box.top + y) * raster.width + box.left + x) * 4;
      const to = (y * box.width + x) * 4;
      for (let channel = 0; channel < 4; channel += 1)
        out[to + channel] = raster.data[from + channel] as number;
      if (border.ground === "clear") continue;
      const alpha = (out[to + 3] as number) / 255;
      if (alpha < 1) {
        for (let channel = 0; channel < 3; channel += 1)
          out[to + channel] = Math.round(
            (out[to + channel] as number) * alpha + (behind[channel] as number) * (1 - alpha),
          );
        out[to + 3] = 255;
        continue;
      }
      const far = distance(raster, from, border.ground);
      if (far >= tolerance * 2) continue;
      const kept = Math.max(0, (far - tolerance) / tolerance);
      for (let channel = 0; channel < 3; channel += 1) {
        const color = ground[channel] as number;
        out[to + channel] = Math.round(color + ((out[to + channel] as number) - color) * kept);
      }
    }
  return out;
}

const luminance = (r: number, g: number, b: number): number => {
  const linear = (channel: number) => (channel / 255) ** 2.2;
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
};

/** The ground a see-through logo reads best on, judged by its outline: white, unless too much of it would vanish there. */
function readableGround(raster: Raster, box: Box): Color {
  const { data, width } = raster;
  const right = box.left + box.width - 1;
  const bottom = box.top + box.height - 1;
  const isSolid = (x: number, y: number) =>
    x >= box.left &&
    x <= right &&
    y >= box.top &&
    y <= bottom &&
    (data[(y * width + x) * 4 + 3] as number) >= 128;
  const lost = { white: 0, ink: 0 };
  const ink = luminance(...INK) + 0.05;
  let outline = 0;
  for (let y = box.top; y <= bottom; y += 1)
    for (let x = box.left; x <= right; x += 1) {
      if (!isSolid(x, y)) continue;
      if (isSolid(x - 1, y) && isSolid(x + 1, y) && isSolid(x, y - 1) && isSolid(x, y + 1))
        continue;
      const at = (y * width + x) * 4;
      const light = luminance(data[at] as number, data[at + 1] as number, data[at + 2] as number);
      outline += 1;
      if (1.05 / (light + 0.05) < 1.6) lost.white += 1;
      if ((light + 0.05) / ink < 1.6) lost.ink += 1;
    }
  const most = outline * 0.08;
  if (lost.white <= most) return WHITE;
  return lost.ink <= most ? INK : SLATE;
}

/** A picture that goes to its edges, a gradient or a photo: kept whole, with its own edges carried on to make the square. */
async function onItsOwnEdges({ raster, box }: Pick<Plan, "raster" | "box">): Promise<Sharp> {
  const longest = Math.max(box.width, box.height);
  const side = Math.min(TREATED_SIDE, Math.max(SMALLEST_SIDE, longest));
  const whole = await sharp(raster.data, {
    raw: { width: raster.width, height: raster.height, channels: 4 },
  })
    .extract(box)
    .flatten({ background: "#ffffff" })
    .resize(side, side, { fit: "inside", kernel: "lanczos3" })
    .png()
    .toBuffer({ resolveWithObject: true });
  const { width, height } = whole.info;
  if (width === side && height === side) return sharp(whole.data);
  const left = Math.floor((side - width) / 2);
  const top = Math.floor((side - height) / 2);
  const around = await sharp(whole.data)
    .extend({
      left,
      right: side - width - left,
      top,
      bottom: side - height - top,
      extendWith: "copy",
    })
    .png()
    .toBuffer();
  return sharp(
    await sharp(around)
      .blur(side / 40)
      .png()
      .toBuffer(),
  ).composite([{ input: whole.data, left, top }]);
}

/**
 * A drawing stays exact while that weighs little more than compressing it, which soils colored edges. What would weigh much more,
 * as a gradient, a photo or a file already soiled, is compressed.
 */
async function encode(image: Sharp): Promise<TreatedImage> {
  const pixels = await image.png().toBuffer();
  const [exact, compressed] = await Promise.all([
    sharp(pixels).webp({ lossless: true, effort: 4 }).toBuffer(),
    sharp(pixels).webp({ quality: 92, smartSubsample: true }).toBuffer(),
  ]);
  const bytes = exact.byteLength <= compressed.byteLength * EXACT_WEIGHT ? exact : compressed;
  return { bytes: new Uint8Array(bytes), contentType: "image/webp" };
}

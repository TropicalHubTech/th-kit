// The pixels of an image and the questions a treatment asks of them.

export interface Raster {
  /** Red, green, blue and alpha, one byte each. */
  data: Uint8Array;
  width: number;
  height: number;
}

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** What lies behind the drawing: one flat color, or nothing. */
export type Ground = readonly [number, number, number] | "clear";

export interface Border {
  ground: Ground;
  /** How much of the border is the ground. */
  share: number;
  /** How much of it is neither the ground nor clearly something else: what a gradient, a shadow or a photo leaves there. */
  blurred: number;
  /** How far a pixel may be from the ground and still be it: more in a file that compression has soiled. */
  tolerance: number;
}

/** Below this a pixel is see-through to the eye. */
export const CLEAR_ALPHA = 24;
/** The loosest a flat color may be. */
const FLAT = 14;
/** From here on two colors are plainly different. */
export const DISTINCT = 60;
const MIN_TOLERANCE = 6;

export const fullBox = ({ width, height }: Raster): Box => ({ left: 0, top: 0, width, height });

/** The largest difference in any channel; a see-through pixel is as far as can be from a color, and an opaque one from nothing. */
export function distance({ data }: Raster, at: number, ground: Ground): number {
  const alpha = data[at + 3] as number;
  if (ground === "clear") return alpha;
  if (alpha < 255 - DISTINCT) return 255;
  return Math.max(
    Math.abs((data[at] as number) - ground[0]),
    Math.abs((data[at + 1] as number) - ground[1]),
    Math.abs((data[at + 2] as number) - ground[2]),
    255 - alpha,
  );
}

export function isSameGround(one: Ground, other: Ground): boolean {
  if (one === "clear" || other === "clear") return one === other;
  return one.every((channel, index) => Math.abs(channel - (other[index] as number)) <= FLAT);
}

/** The places of the pixels along the edge of a box. `inset` leaves out that share of each side at both ends: the corners. */
function borderOf(raster: Raster, box: Box, inset: number): number[] {
  const places: number[] = [];
  const at = (x: number, y: number) => (y * raster.width + x) * 4;
  const right = box.left + box.width - 1;
  const bottom = box.top + box.height - 1;
  const insetX = Math.floor(box.width * inset);
  const insetY = Math.floor(box.height * inset);
  for (let x = box.left + insetX; x <= right - insetX; x += 1)
    places.push(at(x, box.top), at(x, bottom));
  for (let y = box.top + insetY; y <= bottom - insetY; y += 1)
    places.push(at(box.left, y), at(right, y));
  return places;
}

/** How much of the edge of a box answers yes. */
export function borderShare(
  raster: Raster,
  box: Box,
  is: (at: number) => boolean,
  inset = 0,
): number {
  const places = borderOf(raster, box, inset);
  return places.filter(is).length / places.length;
}

/** The color most of these pixels have, give or take: the fullest bucket, then the mean of what falls near it. */
function commonColor({ data }: Raster, places: readonly number[]): Ground {
  const buckets = new Map<number, number[]>();
  let clear = 0;
  for (const at of places) {
    if ((data[at + 3] as number) < CLEAR_ALPHA) {
      clear += 1;
      continue;
    }
    const key =
      (((data[at] as number) >> 4) << 8) |
      (((data[at + 1] as number) >> 4) << 4) |
      ((data[at + 2] as number) >> 4);
    const bucket = buckets.get(key);
    if (bucket) bucket.push(at);
    else buckets.set(key, [at]);
  }
  let fullest: number[] = [];
  for (const bucket of buckets.values()) if (bucket.length > fullest.length) fullest = bucket;
  if (clear >= fullest.length) return "clear";
  // The middle value, not the mean: a few pixels of something else in the bucket do not tint it.
  const middle = (channel: number) =>
    fullest.map((at) => data[at + channel] as number).sort((a, b) => a - b)[
      fullest.length >> 1
    ] as number;
  return [middle(0), middle(1), middle(2)];
}

export function readBorder(raster: Raster, box: Box, inset = 0): Border {
  const places = borderOf(raster, box, inset);
  const ground = commonColor(raster, places);
  const limit = ground === "clear" ? CLEAR_ALPHA : FLAT;
  const near: number[] = [];
  let blurred = 0;
  for (const at of places) {
    const far = distance(raster, at, ground);
    if (far <= limit) near.push(far);
    else if (far < DISTINCT) blurred += 1;
  }
  near.sort((a, b) => a - b);
  const noise = near[Math.floor(near.length * 0.98)] ?? 0;
  return {
    ground,
    share: near.length / places.length,
    blurred: blurred / places.length,
    tolerance: Math.min(CLEAR_ALPHA, Math.max(MIN_TOLERANCE, Math.round(noise * 1.6))),
  };
}

/** The first and the last line with something drawn. A line or two at the very edge, apart from the rest, is what a crop left there. */
function drawnSpan(counts: Uint32Array, across: number): [number, number] {
  const isDrawn = (index: number) => (counts[index] as number) > across * 0.002;
  const { length } = counts;
  const sliver = Math.min(3, Math.ceil(length * 0.02));
  const innerFrom = (start: number, step: 1 | -1): number => {
    let run = 0;
    while (run <= sliver && isDrawn(start + run * step)) run += 1;
    if (run === 0 || run > sliver) return start;
    for (let gap = run; gap < run + length * 0.02; gap += 1)
      if (isDrawn(start + gap * step)) return start;
    return start + run * step;
  };
  let first = innerFrom(0, 1);
  let last = innerFrom(length - 1, -1);
  while (first <= last && !isDrawn(first)) first += 1;
  while (last > first && !isDrawn(last)) last -= 1;
  return first > last ? [-1, -1] : [first, last];
}

/** The smallest box that holds everything in `box` that is not the ground; null when there is nothing. Lone specks do not count. */
export function drawingBox(
  raster: Raster,
  box: Box,
  { ground, tolerance }: Pick<Border, "ground" | "tolerance">,
): Box | null {
  const rows = new Uint32Array(box.height);
  const columns = new Uint32Array(box.width);
  for (let y = 0; y < box.height; y += 1)
    for (let x = 0; x < box.width; x += 1) {
      const at = ((box.top + y) * raster.width + box.left + x) * 4;
      if (distance(raster, at, ground) <= tolerance) continue;
      rows[y] = (rows[y] as number) + 1;
      columns[x] = (columns[x] as number) + 1;
    }
  const [top, bottom] = drawnSpan(rows, box.width);
  const [left, right] = drawnSpan(columns, box.height);
  if (top < 0 || left < 0) return null;
  return {
    left: box.left + left,
    top: box.top + top,
    width: right - left + 1,
    height: bottom - top + 1,
  };
}

/** How much of a box is the ground. */
export function groundShare(
  raster: Raster,
  box: Box,
  { ground, tolerance }: Pick<Border, "ground" | "tolerance">,
): number {
  let count = 0;
  for (let y = box.top; y < box.top + box.height; y += 1)
    for (let x = box.left; x < box.left + box.width; x += 1)
      if (distance(raster, (y * raster.width + x) * 4, ground) <= tolerance) count += 1;
  return count / (box.width * box.height);
}

/** The picture between two black bars, above and below or on the sides, as a screenshot leaves. */
export function withoutBlackBars(raster: Raster, box: Box): Box {
  const { data, width } = raster;
  const isDark = (x: number, y: number) => {
    const at = (y * width + x) * 4;
    return Math.max(data[at] as number, data[at + 1] as number, data[at + 2] as number) <= 16;
  };
  const barsOf = (
    length: number,
    across: number,
    isDarkAt: (along: number, at: number) => boolean,
  ) => {
    const isBar = (along: number) => {
      for (let at = 0; at < across; at += 1) if (!isDarkAt(along, at)) return false;
      return true;
    };
    let before = 0;
    while (before < length && isBar(before)) before += 1;
    let after = 0;
    while (after < length - before && isBar(length - 1 - after)) after += 1;
    return before > 0 && after > 0 && before + after < length ? [before, after] : [0, 0];
  };
  const [top = 0, bottom = 0] = barsOf(box.height, box.width, (y, x) =>
    isDark(box.left + x, box.top + y),
  );
  const [left = 0, right = 0] = barsOf(box.width, box.height, (x, y) =>
    isDark(box.left + x, box.top + y),
  );
  return {
    left: box.left + left,
    top: box.top + top,
    width: box.width - left - right,
    height: box.height - top - bottom,
  };
}

import { RGBA } from "@opentui/core";
import { KITS } from "../catalog.ts";

type Rgb = readonly [number, number, number];

const rgb = (hex: string): Rgb => [
  Number.parseInt(hex.slice(1, 3), 16),
  Number.parseInt(hex.slice(3, 5), 16),
  Number.parseInt(hex.slice(5, 7), 16),
];

/** The colors of the THKit site. */
export const GROUND_RGB = rgb("#10312b");
export const CREAM_RGB = rgb("#fdf5eb");
/** The letters of the name while they wait for their kit. */
export const UNLIT_RGB = rgb("#2b6155");
const LEAF = ["#ff4800", "#fd353f", "#f8235f", "#f0127a", "#e40694"].map(rgb);
/** The leaf again, lightened until it reads as text on the green. */
const LEAF_TEXT = ["#ff8e66", "#ff8f8a", "#ff94ab", "#ff9cc8"].map(rgb);

export const mix = (from: Rgb, to: Rgb, amount: number): Rgb => [
  from[0] + (to[0] - from[0]) * amount,
  from[1] + (to[1] - from[1]) * amount,
  from[2] + (to[2] - from[2]) * amount,
];

export const toColor = ([red, green, blue]: Rgb): RGBA =>
  RGBA.fromInts(Math.round(red), Math.round(green), Math.round(blue));

function along(stops: readonly Rgb[], position: number): Rgb {
  const place = Math.min(1, Math.max(0, position)) * (stops.length - 1);
  const index = Math.min(stops.length - 2, Math.floor(place));
  return mix(stops[index] ?? CREAM_RGB, stops[index + 1] ?? CREAM_RGB, place - index);
}

export const leafAt = (position: number): Rgb => along(LEAF, position);

export const COLOR = {
  ground: toColor(GROUND_RGB),
  focus: toColor(rgb("#1d463e")),
  cream: toColor(CREAM_RGB),
  sand: toColor(rgb("#d3cdbd")),
  soft: toColor(rgb("#a9c4ba")),
  mark: toColor(rgb("#7fa398")),
  orange: toColor(rgb("#ff8e66")),
  pink: toColor(rgb("#ff9cc8")),
  clear: RGBA.fromInts(0, 0, 0, 0),
} as const;

const KIT_COLORS = new Map(
  KITS.map((kit, index) => [kit.slug, toColor(along(LEAF_TEXT, index / (KITS.length - 1)))]),
);

/** Each kit holds one shade of the leaf, by its place in the table. */
export const kitColor = (slug: string): RGBA => KIT_COLORS.get(slug) ?? COLOR.pink;

export type { Rgb };

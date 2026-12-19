/**
 * Graphics tier from the (already sanitized) renderer text, applied on the
 * reader side: a small static table of patterns, no network. The collector
 * only writes the brand family, so most texts land on a broad tier; anything
 * the table does not know is `unknown`.
 */
import type { GpuClass } from "../core/index.ts";

/** Tier of a graphics adapter, from software rendering up to high end. */
export type GpuTier =
  | "software"
  | "integrated"
  | "mobile"
  | "discrete"
  | "entry"
  | "midrange"
  | "high"
  | "unknown";

/** Every tier, in display order (worst first). */
export const GPU_TIERS: readonly GpuTier[] = [
  "software",
  "integrated",
  "mobile",
  "discrete",
  "entry",
  "midrange",
  "high",
  "unknown",
];

/** Label shown to people (pt-BR). */
export const GPU_TIER_LABELS: Record<GpuTier, string> = {
  software: "software",
  integrated: "integrada",
  mobile: "móvel",
  discrete: "discreta",
  entry: "entrada",
  midrange: "intermediária",
  high: "alta",
  unknown: "desconhecida",
};

/**
 * Ordered rules: the first pattern that matches decides. Underscores are read
 * as spaces, so `nvidia_geforce` and `intel_uhd` behave like the long names.
 * `discrete` is a discrete card whose series is unknown (a bare family such as
 * `nvidia` or `geforce`); a card with a known series gets a finer tier.
 */
const RULES: ReadonlyArray<readonly [RegExp, GpuTier]> = [
  [/swiftshader|llvmpipe|lavapipe|softpipe|software|basic render/i, "software"],
  [
    /rtx\s*\d0[7-9]0|rtx\s*[3-9]0[89]0|titan|rx\s*[67][89]00|apple\s*m\d?\s*(?:pro|max|ultra)/i,
    "high",
  ],
  [
    /rtx\s*\d|gtx\s*10[6-8]0|gtx\s*16[5-8]0|rx\s*5[6-9]0|rx\s*6[5-7]00|arc|apple\s*m\d/i,
    "midrange",
  ],
  [
    /gt\s*\d{3,4}|gtx\s*(9\d0|10[0-5]0|16[0-4]0)|geforce\s*mx|radeon\s*(r[3-9]|rx\s*5[0-5]0)/i,
    "entry",
  ],
  [/adreno|mali|powervr|qualcomm|imagination|^arm$/i, "mobile"],
  [/intel|uhd|iris|radeon\s*(vega|graphics)|apple/i, "integrated"],
  [/nvidia|geforce|rtx|gtx|quadro|tesla|radeon\s*(rx|pro)/i, "discrete"],
];

/**
 * Maps the renderer text to a tier. When the text says nothing the table
 * knows, the class the collector wrote (`gpuCls`) still settles software,
 * integrated, discrete and mobile; everything else (a bare `amd`, `radeon`, `other`)
 * is `unknown`.
 *
 * @example
 * gpuTierOf('SwiftShader') // 'software'
 * gpuTierOf('nvidia_geforce') // 'discrete'
 */
export function gpuTierOf(
  renderer: string | null | undefined,
  gpuClass?: GpuClass | string | null,
): GpuTier {
  const text = (renderer ?? "").replaceAll("_", " ").trim();
  for (const [pattern, tier] of RULES) {
    if (pattern.test(text)) return tier;
  }
  if (
    gpuClass === "software" ||
    gpuClass === "integrated" ||
    gpuClass === "discrete" ||
    gpuClass === "mobile"
  )
    return gpuClass;
  return "unknown";
}

/** How many of the items fall in each tier (every tier present, zero included). */
export function countByGpuTier(
  items: ReadonlyArray<{ profile: { gpuTier: GpuTier } }>,
): Record<GpuTier, number> {
  const counts = Object.fromEntries(GPU_TIERS.map((tier) => [tier, 0])) as Record<GpuTier, number>;
  for (const item of items) counts[item.profile.gpuTier] += 1;
  return counts;
}

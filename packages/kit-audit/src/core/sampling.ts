/**
 * Session sampling: the decision is made once per session, from a seed, so
 * the same session always gets the same answer (and a browser session and
 * its server twin, which share the seed, are kept or dropped together).
 */

/** FNV-1a, 32 bits: small, dependency free and stable across hosts. */
function hash32(text: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash;
}

/** Maps a seed to a stable number in `[0, 1)`; the same seed always gives the same number. */
export function seedToUnit(seed: string): number {
  return hash32(seed) / 0x1_0000_0000;
}

/**
 * Whether a session is kept. `rate` is clamped to `0..1`; anything that is
 * not a number (or is missing) keeps everything.
 *
 * @param seed Stable text of the session (usually its id).
 * @param rate Share of sessions kept. Default: keep all.
 * @example
 * isSessionSampled('session-1', 0.1) // same answer on every call
 */
export function isSessionSampled(seed: string, rate: number | undefined): boolean {
  if (rate === undefined || typeof rate !== "number" || Number.isNaN(rate)) {
    return true;
  }
  if (rate >= 1) return true;
  if (rate <= 0) return false;
  return seedToUnit(seed) < rate;
}

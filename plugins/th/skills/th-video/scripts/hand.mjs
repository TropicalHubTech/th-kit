// How a person moves and types, as numbers that come out the same in every take.

/** Repeats itself for the same seed, so a second take has the same rhythm. */
export function createRandom(seed = 1) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Minimum jerk: leaves and arrives at rest, the shape of a real reach. */
const reach = (t) => t * t * t * (t * (t * 6 - 15) + 10);

/** Longer for a far or small target (Fitts), within what is pleasant to watch. */
export const reachMs = (distance, size = 40) =>
  Math.round(Math.min(900, Math.max(320, 180 + 130 * Math.log2(distance / Math.max(size, 12) + 1))));

/** Points from one place to another, one for each frame, on a shallow arc. The last one is exactly the target. */
export function reachPath(from, to, frames, bend = 0.06) {
  const [dx, dy] = [to.x - from.x, to.y - from.y];
  return Array.from({ length: frames }, (_, index) => {
    const t = reach((index + 1) / frames);
    const lift = Math.sin(Math.PI * t) * bend;
    return { x: from.x + dx * t + dy * lift, y: from.y + dy * t - dx * lift };
  });
}

/** The wait before each character, in ms: uneven, a little longer after a space and at the start of a word. */
export function typingDelays(text, random, mean = 105) {
  return [...text].map((character, index) => {
    const isPause = index > 0 && /[\s,.]/.test(text[index - 1]);
    return mean * (0.65 + random() * 0.7) * (isPause ? 1.5 : 1) * (/[A-ZÀ-Ü]/.test(character) ? 1.25 : 1);
  });
}

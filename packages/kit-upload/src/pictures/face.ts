// Finds where a face is, so a photo is never cropped at the forehead. It says nothing of whose face it is, and keeps nothing.
// A port of picojs (MIT, see assets/LICENSE.md): a cascade of small comparisons between two pixels, light enough for a request.
import { resolve } from "node:path";
import cascadeFile from "../../assets/face-cascade.bin" with { type: "file" };

export interface Face {
  /** The middle of the face, and the side of the square that holds it from forehead to chin. */
  x: number;
  y: number;
  size: number;
}

type Classify = (row: number, column: number, size: number) => number;

interface Cascade {
  depth: number;
  codes: Int8Array;
  predictions: Float32Array;
  thresholds: Float32Array;
}

/** Absolute as it is; in a bundled server, a file next to the bundle. */
const CASCADE_FILE = resolve(import.meta.dir, cascadeFile);
/** The sum of overlapping hits from which a face is a face and not a pattern on a wall. */
const SURE = 12;
/** Hits that overlap this much are the same face. */
const SAME_FACE = 0.2;

let cascade: Promise<Cascade> | undefined;

async function loadCascade(): Promise<Cascade> {
  const bytes = await Bun.file(CASCADE_FILE).arrayBuffer();
  const view = new DataView(bytes);
  // The first 8 bytes tell how it was trained, which nothing here needs.
  const depth = view.getInt32(8, true);
  const trees = view.getInt32(12, true);
  const leaves = 2 ** depth;
  const codes = new Int8Array(trees * leaves * 4);
  const predictions = new Float32Array(trees * leaves);
  const thresholds = new Float32Array(trees);
  let at = 16;
  for (let tree = 0; tree < trees; tree += 1) {
    // Nodes are counted from 1, so the first place of each tree stays empty.
    codes.set(new Int8Array(bytes, at, 4 * leaves - 4), tree * leaves * 4 + 4);
    at += 4 * leaves - 4;
    for (let leaf = 0; leaf < leaves; leaf += 1, at += 4)
      predictions[tree * leaves + leaf] = view.getFloat32(at, true);
    thresholds[tree] = view.getFloat32(at, true);
    at += 4;
  }
  return { depth, codes, predictions, thresholds };
}

/** Above zero where a face may be; most places are given up on after a few comparisons. */
function classifier(
  { depth, codes, predictions, thresholds }: Cascade,
  gray: Uint8Array,
  width: number,
): Classify {
  const leaves = 2 ** depth;
  const code = (index: number) => codes[index] as number;
  return (row, column, size) => {
    const y = row * 256;
    const x = column * 256;
    const pixel = (at: number) =>
      gray[((y + code(at) * size) >> 8) * width + ((x + code(at + 1) * size) >> 8)] as number;
    let sum = 0;
    for (let tree = 0; tree < thresholds.length; tree += 1) {
      const root = tree * leaves * 4;
      let node = 1;
      for (let level = 0; level < depth; level += 1) {
        const at = root + 4 * node;
        node = 2 * node + (pixel(at) <= pixel(at + 2) ? 1 : 0);
      }
      sum += predictions[leaves * tree + node - leaves] as number;
      if (sum <= (thresholds[tree] as number)) return -1;
    }
    return sum - (thresholds[thresholds.length - 1] as number);
  };
}

type Hit = Face & { score: number };

function overlap(one: Face, other: Face): number {
  const shared = (a: number, b: number) =>
    Math.max(
      0,
      Math.min(a + one.size / 2, b + other.size / 2) -
        Math.max(a - one.size / 2, b - other.size / 2),
    );
  const both = shared(one.x, other.x) * shared(one.y, other.y);
  return both / (one.size ** 2 + other.size ** 2 - both);
}

/** Hits over the same face become one, with their mean place and the sum of their scores. */
function merged(hits: Hit[]): Hit[] {
  const pending = hits.toSorted((a, b) => b.score - a.score);
  const faces: Hit[] = [];
  for (let best = pending[0]; best; best = pending[0]) {
    const same = pending.filter((hit) => hit === best || overlap(best as Hit, hit) > SAME_FACE);
    const mean = (key: "x" | "y" | "size") =>
      same.reduce((sum, hit) => sum + hit[key], 0) / same.length;
    faces.push({
      x: mean("x"),
      y: mean("y"),
      size: mean("size"),
      score: same.reduce((sum, hit) => sum + hit.score, 0),
    });
    pending.splice(0, pending.length, ...pending.filter((hit) => !same.includes(hit)));
  }
  return faces;
}

/** The main face of a grayscale picture: large and plain to see. Null when it is sure of none. */
export async function findFace(
  gray: Uint8Array,
  width: number,
  height: number,
): Promise<Face | null> {
  // A read that fails, such as with too many files open, is tried again by the next picture.
  cascade ??= loadCascade().catch((error: unknown) => {
    cascade = undefined;
    throw error;
  });
  const classify = classifier(await cascade, gray, width);
  const shorter = Math.min(width, height);
  const hits: Hit[] = [];
  for (let size = Math.max(24, shorter * 0.08); size <= shorter; size *= 1.08) {
    const step = Math.max(1, Math.floor(size * 0.07));
    const edge = Math.floor(size / 2 + 1);
    for (let y = edge; y <= height - edge; y += step)
      for (let x = edge; x <= width - edge; x += step) {
        const score = classify(y, x, size);
        if (score > 0) hits.push({ x, y, size, score });
      }
    // The search takes a tenth of a second: between two sizes the server answers who else is waiting.
    await new Promise((resolve) => setImmediate(resolve));
  }
  const [face] = merged(hits)
    .filter(({ score }) => score >= SURE)
    .toSorted((a, b) => b.size * b.score - a.size * a.score);
  return face ? { x: face.x, y: face.y, size: face.size } : null;
}

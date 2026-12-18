import { EvalDeclarationError, ScopeMixError } from "./errors.ts";
import type { EvalCase, Split, SplitRecord } from "./types.ts";

// The split is a fixed draw: every case gets a number from its id and the seed (an FNV-1a hash, no clock, no randomness), the
// lowest numbers are held out. The draw is made once, before the first round, and is written down (`SplitRecord`): a case that
// arrives later is assigned by the same rule and never moves another one. The search never sees the held-out cases.

export const DEFAULT_HELD_OUT_SHARE = 0.3;

/** FNV-1a over the text, as an unsigned 32-bit number. */
function hash(text: string): number {
  let value = 0x811c9dc5;
  for (let index = 0; index < text.length; index++) {
    value ^= text.charCodeAt(index);
    value = Math.imul(value, 0x01000193) >>> 0;
  }
  return value;
}

const drawOf = (seed: string, caseId: string): number => hash(`${seed}\n${caseId}`) / 0x1_0000_0000;

function assertShare(share: number): void {
  if (!(share > 0 && share <= 0.5))
    throw new EvalDeclarationError(
      `heldOutShare must be above 0 and at most 0.5 (a third is the usual); got ${share}.`,
    );
}

/** Draws the split of a set of cases. At least one case is held out and at least one stays for training. */
export function createSplit(
  caseIds: readonly string[],
  seed: string,
  heldOutShare = DEFAULT_HELD_OUT_SHARE,
): SplitRecord {
  assertShare(heldOutShare);
  if (seed.trim() === "")
    throw new EvalDeclarationError("The split needs a seed written down with the eval.");
  if (new Set(caseIds).size !== caseIds.length)
    throw new EvalDeclarationError("Case ids must be unique: the split is drawn from them.");
  if (caseIds.length < 2)
    throw new EvalDeclarationError(
      "An eval needs at least two cases: one to train on and one held out. Add cases before declaring it.",
    );
  const ranked = [...caseIds].sort(
    (left, right) => drawOf(seed, left) - drawOf(seed, right) || left.localeCompare(right),
  );
  const heldCount = Math.min(
    caseIds.length - 1,
    Math.max(1, Math.round(caseIds.length * heldOutShare)),
  );
  const heldOut = new Set(ranked.slice(0, heldCount));
  return {
    seed,
    heldOutShare,
    train: caseIds.filter((id) => !heldOut.has(id)),
    heldOut: caseIds.filter((id) => heldOut.has(id)),
  };
}

/** Keeps a recorded split and gives the cases it does not know a side by the same rule: nothing already assigned moves. */
export function extendSplit(record: SplitRecord, caseIds: readonly string[]): SplitRecord {
  const known = new Set([...record.train, ...record.heldOut]);
  const added = caseIds.filter((id) => !known.has(id));
  const stillThere = (ids: readonly string[]) => ids.filter((id) => caseIds.includes(id));
  return {
    ...record,
    train: [
      ...stillThere(record.train),
      ...added.filter((id) => drawOf(record.seed, id) >= record.heldOutShare),
    ],
    heldOut: [
      ...stillThere(record.heldOut),
      ...added.filter((id) => drawOf(record.seed, id) < record.heldOutShare),
    ],
  };
}

export function splitOf(record: SplitRecord, caseId: string): Split {
  if (record.heldOut.includes(caseId)) return "held_out";
  if (record.train.includes(caseId)) return "train";
  throw new ScopeMixError(
    `Case "${caseId}" is not in the recorded split: it was added after the draw. Extend the split with extendSplit before running.`,
  );
}

export function casesOf<Input, Expected>(
  cases: readonly EvalCase<Input, Expected>[],
  record: SplitRecord,
  split: Split,
): EvalCase<Input, Expected>[] {
  return cases.filter((entry) => splitOf(record, entry.id) === split);
}

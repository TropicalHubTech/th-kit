import { type FieldValues, isSameValue } from "./fields.ts";
import { DRAFT_LIFETIME_DAYS } from "./protocol.ts";

const DAY_MS = 86_400_000;

/** The one written last. On the same instant, the one already here stays: nothing moves for nothing. */
export function newerDraft<Kept extends { savedAt: string }>(
  here: Kept | null,
  arriving: Kept | null,
): Kept | null {
  if (!here) return arriving;
  if (!arriving) return here;
  return Date.parse(arriving.savedAt) > Date.parse(here.savedAt) ? arriving : here;
}

/** Not written for `DRAFT_LIFETIME_DAYS`: it is gone, here as in the account. */
export const isExpired = (
  draft: { savedAt: string },
  now: string,
  lifetimeDays: number = DRAFT_LIFETIME_DAYS,
): boolean => Date.parse(now) - Date.parse(draft.savedAt) >= lifetimeDays * DAY_MS;

export interface Reconciled {
  values: FieldValues;
  /** Changed by the person in the draft and by somebody else in the record, each to something else: the person chooses. */
  conflicts: string[];
}

/**
 * A draft of a change, put over the record as it is now. `base` is the record when the writing started. A field only the person
 * changed keeps the draft; a field only somebody else changed takes the record; a field both changed, differently, keeps the draft and
 * is named in `conflicts`, so neither version is lost before the person chooses.
 */
export function reconcile(base: FieldValues, draft: FieldValues, current: FieldValues): Reconciled {
  const values: FieldValues = { ...current };
  const conflicts: string[] = [];
  for (const field of Object.keys(current)) {
    if (!(field in draft)) continue;
    const isOwn = !isSameValue(draft[field], base[field]);
    const isOther = field in base && !isSameValue(current[field], base[field]);
    if (!isOwn) continue;
    values[field] = draft[field];
    if (isOther && !isSameValue(draft[field], current[field])) conflicts.push(field);
  }
  return { values, conflicts };
}

/** The draft says nothing the record does not: keeping it would only show a notice about nothing. */
export const isEmptyDraft = (draft: FieldValues, current: FieldValues): boolean =>
  Object.keys(current).every(
    (field) => !(field in draft) || isSameValue(draft[field], current[field]),
  );

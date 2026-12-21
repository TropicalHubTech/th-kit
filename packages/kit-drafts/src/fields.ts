import type { FieldValues } from "./protocol.ts";

export type { FieldValues };

const isFile = (value: unknown): boolean =>
  (typeof Blob !== "undefined" && value instanceof Blob) ||
  (typeof FileList !== "undefined" && value instanceof FileList);
const holdsFile = (value: unknown): boolean =>
  isFile(value) || (Array.isArray(value) && value.some(isFile));

/**
 * What goes into the draft: every field but the ones left out (secrets, files), as plain JSON. A file is never kept, and its name is
 * kept by the form only when the form says so.
 */
export function keptValues(values: object, exclude: readonly string[] = []): FieldValues {
  const left = new Set(exclude);
  return JSON.parse(
    JSON.stringify(
      Object.fromEntries(Object.entries(values).filter(([field]) => !left.has(field))),
      // As JSON a file is `{}`, and the form would get that back in its place.
      (_field, value: unknown) => (holdsFile(value) ? undefined : value),
    ),
  ) as FieldValues;
}

/**
 * The form as the draft left it: the fields of the draft over the ones it starts with. A field the form no longer has is dropped, and
 * a field left out always comes from the form, never from an older draft that still had it.
 */
export function restoredValues<Values extends object>(
  starting: Values,
  kept: FieldValues,
  exclude: readonly string[] = [],
): Values {
  const left = new Set(exclude);
  const restored: FieldValues = { ...(starting as FieldValues) };
  for (const [field, value] of Object.entries(kept))
    if (field in starting && !left.has(field)) restored[field] = value;
  return restored as Values;
}

export const isSameValue = (one: unknown, other: unknown): boolean =>
  JSON.stringify(one) === JSON.stringify(other);

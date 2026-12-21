import { draftKeyOf } from "./draft-key.ts";

/** What a form declares to keep what is typed in it. The base does the rest. */
export interface DraftDeclaration<Values extends object> {
  /** What is typed: "invoice", "client". One name per form and per way of using it ("invoice-renewal"). */
  form: string;
  /** The record that is edited, or the one it is created in. Null for what is created at the top. */
  subjectId: string | null;
  /** One of several in the same place. */
  part?: string;
  /** It changes a record: what somebody else changes in it meanwhile is chosen field by field. */
  isEdit?: boolean;
  /** Never kept: secrets, codes, files. */
  exclude?: readonly (keyof Values & string)[];
  /** How the queue of sends names it. */
  label: (values: Values) => string;
  /** The names of the fields on screen, for the choice between the draft and the record. */
  fieldLabels?: Partial<Record<keyof Values & string, string>>;
  /** A value as the person reads it, in that choice. Default: plain text of the value. */
  describe?: (field: keyof Values & string, value: unknown) => string;
}

/** A field that the person and somebody else both changed, each to something else. */
export interface DraftConflict {
  field: string;
  label: string;
  own: string;
  current: string;
}

/** The place of a form on screen: the record it edits or is created in, and which of several in it. */
export interface DraftFormPlace {
  subjectId?: string | null;
  part?: string;
}

/** A form declared once: give it the place it is drawn in and it says its declaration. */
export type DraftForm<Values extends object> = (place?: DraftFormPlace) => DraftDeclaration<Values>;

/**
 * Declares the drafts of a form in one place, to use on every screen that draws it. A form that is not declared is not kept; a second
 * form is one more declaration, nothing else.
 */
export function defineDraftForm<Values extends object>(
  spec: Omit<DraftDeclaration<Values>, "subjectId" | "part">,
): DraftForm<Values> {
  // Throws now, at the declaration, and not the first time somebody types.
  draftKeyOf({ form: spec.form, subjectId: null });
  return (place = {}) => ({
    ...spec,
    subjectId: place.subjectId ?? null,
    ...(place.part !== undefined && { part: place.part }),
  });
}

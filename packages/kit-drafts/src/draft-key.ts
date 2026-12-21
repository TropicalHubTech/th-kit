import { isDraftKey } from "./protocol.ts";

/** What a form says about itself to have a draft: the rest is the base's. */
export interface DraftPlace {
  /** What is typed: "invoice", "client", "description". One name per form and per way of using it ("invoice-renewal"). */
  form: string;
  /** The record that is edited, or the one it is created in. Null for what is created at the top. */
  subjectId: string | null;
  /** One of several in the same place: an answer, a comment being changed. */
  part?: string;
}

/** The same place always gives the same key, and two places never share one. Throws on a place that could not be kept. */
export function draftKeyOf({ form, subjectId, part }: DraftPlace): string {
  const key = [form, subjectId ?? "new", ...(part === undefined ? [] : [part])].join(":");
  // A colon inside the subject would read as the start of the part: two places, one key.
  if (!isDraftKey(key) || key.split(":").length !== (part === undefined ? 2 : 3))
    throw new TypeError(
      `draftKeyOf: "${key}" is not a draft key. The form is lowercase letters, digits and dashes starting with a letter (up to 40), the subject an id of letters, digits, dots, dashes or underscores (up to 80) or null, the part lowercase letters, digits and dashes.`,
    );
  return key;
}

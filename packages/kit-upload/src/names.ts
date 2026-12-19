export const MAX_NAME = 255;

/** A name and nothing more: what a disk or a header would read as something else becomes a space. */
export const cleanName = (name: string): string =>
  name.replace(/[\p{Cc}\p{Bidi_Control}/\\]+/gu, " ").trim();

// Reading one text field of a structured answer while the JSON is still arriving: only the top-level object is looked at, so a
// field of the same name nested in it, or anything else the model writes, is never taken for the text.

export interface PartialAnswer {
  /** The text of the field so far, decoded; absent while it has not started (or is not a string). Only ever grows. */
  text?: string;
  /** Whether the field's string has closed: `text` is all of it. */
  isComplete: boolean;
  /** The members of the object that have arrived whole, the field included once it is. */
  fields: Record<string, unknown>;
}

const ESCAPES: Record<string, string> = {
  '"': '"',
  "\\": "\\",
  "/": "/",
  b: "\b",
  f: "\f",
  n: "\n",
  r: "\r",
  t: "\t",
};

interface Text {
  value: string;
  /** Index after the closing quote, or null when the text is still arriving. */
  end: number | null;
}

/** Decodes the string that starts at the quote at `start`, holding back whatever is still half written. */
function readString(source: string, start: number): Text {
  let value = "";
  for (let index = start + 1; index < source.length; index++) {
    const character = source[index];
    if (character === '"') return { value, end: index + 1 };
    if (character !== "\\") {
      value += character;
      continue;
    }
    const escaped = source[index + 1];
    if (escaped === undefined) break;
    if (escaped === "u") {
      const hex = source.slice(index + 2, index + 6);
      if (hex.length < 4) break;
      value += String.fromCharCode(Number.parseInt(hex, 16));
      index += 5;
    } else {
      value += ESCAPES[escaped] ?? escaped;
      index += 1;
    }
  }
  // The first half of a surrogate pair means nothing alone.
  const last = value.charCodeAt(value.length - 1);
  return { value: last >= 0xd800 && last <= 0xdbff ? value.slice(0, -1) : value, end: null };
}

const skipSpace = (source: string, index: number): number => {
  let next = index;
  while (next < source.length && " \t\n\r".includes(source[next] as string)) next++;
  return next;
};

/** Where the value that is not a string and starts at `start` ends, or null while it may still grow. */
function endOfValue(source: string, start: number): number | null {
  let depth = 0;
  for (let index = start; index < source.length; index++) {
    const character = source[index] as string;
    if (character === '"') {
      const text = readString(source, index);
      if (text.end === null) return null;
      index = text.end - 1;
    } else if (character === "{" || character === "[") depth++;
    else if (character === "}" || character === "]") {
      // Closes the object around it (a bare number or word before), or itself.
      if (depth === 0) return index;
      depth--;
      if (depth === 0) return index + 1;
    } else if (depth === 0 && (character === "," || " \t\n\r".includes(character))) return index;
  }
  return null;
}

/**
 * The text of `field` in the JSON object that `partial` is the beginning of (a code fence or a few words before it are
 * skipped). What comes before the field in the object is in `fields`, so a caller can decide on it before showing the text:
 * ask the model to write it first.
 */
export function readPartialAnswer(partial: string, field: string): PartialAnswer {
  const result: PartialAnswer = { isComplete: false, fields: {} };
  const open = partial.indexOf("{");
  if (open === -1) return result;
  let index = open + 1;
  for (;;) {
    index = skipSpace(partial, index);
    if (partial[index] === ",") index = skipSpace(partial, index + 1);
    if (partial[index] !== '"') return result;
    const key = readString(partial, index);
    if (key.end === null) return result;
    index = skipSpace(partial, key.end);
    if (partial[index] !== ":") return result;
    index = skipSpace(partial, index + 1);
    const isWanted = key.value === field;
    if (partial[index] === '"') {
      const text = readString(partial, index);
      if (isWanted) result.text = text.value;
      if (text.end === null) return result;
      if (isWanted) result.isComplete = true;
      result.fields[key.value] = text.value;
      index = text.end;
      continue;
    }
    const end = endOfValue(partial, index);
    if (end === null) return result;
    try {
      result.fields[key.value] = JSON.parse(partial.slice(index, end));
    } catch {
      // Not JSON: nothing after it can be trusted.
      return result;
    }
    index = end;
  }
}

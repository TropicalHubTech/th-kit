/**
 * Reads the first complete JSON object out of a model reply, tolerating a code fence and prose around it.
 * Throws an error that says the reply held no usable object (callers count that as an invalid answer).
 */
export function extractJsonObject(text: string): unknown {
  const start = text.indexOf("{");
  for (let from = start; from !== -1; from = text.indexOf("{", from + 1)) {
    const end = objectEnd(text, from);
    if (end === -1) continue;
    try {
      return JSON.parse(text.slice(from, end + 1));
    } catch {
      // not an object after all (e.g. braces in prose): try the next opening brace
    }
  }
  throw new Error("The model reply holds no JSON object.");
}

/** Index of the brace that closes the object opened at `from`, skipping strings; -1 when it never closes. */
function objectEnd(text: string, from: number): number {
  let depth = 0;
  let inString = false;
  for (let index = from; index < text.length; index++) {
    const char = text[index];
    if (inString) {
      if (char === "\\") index++;
      else if (char === '"') inString = false;
    } else if (char === '"') inString = true;
    else if (char === "{") depth++;
    else if (char === "}" && --depth === 0) return index;
  }
  return -1;
}

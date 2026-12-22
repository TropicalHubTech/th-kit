export type TokenKind = "string" | "comment" | "keyword" | "number" | "call";

export interface Token {
  text: string;
  kind?: TokenKind;
}

// strings are matched first, so that the slashes of an address are not read as a comment
const TOKENS =
  /(?<string>"[^"\n]*"|`[^`]*`)|(?<comment>\/\/[^\n]*)|(?<keyword>\b(?:import|from|export|const|await|async|function|new|return|try|catch|else|if|throw)\b)|(?<number>\b\d+\b)|(?<call>\b[A-Za-z_]\w*(?=\())/g;

/** Splits a sample into the pieces that are coloured and the text between them. */
export function highlight(code: string): Token[] {
  const tokens: Token[] = [];
  let end = 0;
  for (const match of code.matchAll(TOKENS)) {
    const [text] = match;
    const kind = Object.entries(match.groups ?? {}).find(([, part]) => part !== undefined)?.[0];
    if (match.index > end) tokens.push({ text: code.slice(end, match.index) });
    tokens.push({ text, kind: kind as TokenKind });
    end = match.index + text.length;
  }
  if (end < code.length) tokens.push({ text: code.slice(end) });
  return tokens;
}

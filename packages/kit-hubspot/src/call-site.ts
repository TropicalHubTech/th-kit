// Answers one question for `check --fix`: is this string the first argument of the platform's `fetch` or of `axios`? A small
// JavaScript and TypeScript tokenizer, not a parser: whatever it cannot make sense of is not recognized, so nothing gets
// rewritten there.

export interface Token {
  kind: "string" | "comment" | "word" | "punct" | "regex";
  start: number;
  /** Exclusive. Strings include their quotes. */
  end: number;
  text: string;
}

const PUNCTUATION = ["=>", "?.", "??", "&&", "||"];
/** Words after which a `/` starts a regular expression. */
const BEFORE_REGEX = new Set([
  "await",
  "case",
  "delete",
  "do",
  "else",
  "in",
  "new",
  "of",
  "return",
  "throw",
  "typeof",
  "void",
  "yield",
]);

/** End of a quoted string, or -1 when the line ends first (an apostrophe in JSX text, say). */
function quotedEnd(text: string, start: number): number {
  const quote = text[start];
  for (let index = start + 1; index < text.length; index++) {
    if (text[index] === "\\") index++;
    else if (text[index] === quote) return index + 1;
    else if (text[index] === "\n") break;
  }
  return -1;
}

/** End of a template literal, its `${...}` expressions included. */
function templateEnd(text: string, start: number): number {
  for (let index = start + 1; index < text.length; index++) {
    if (text[index] === "\\") index++;
    else if (text[index] === "`") return index + 1;
    else if (text[index] === "$" && text[index + 1] === "{")
      index = expressionEnd(text, index + 2) - 1;
  }
  return text.length;
}

function expressionEnd(text: string, start: number): number {
  let depth = 1;
  for (let index = start; index < text.length; index++) {
    const character = text[index];
    if (character === "{") depth++;
    else if (character === "}" && --depth === 0) return index + 1;
    else if (character === "`") index = templateEnd(text, index) - 1;
    else if (character === '"' || character === "'")
      index = Math.max(index, quotedEnd(text, index) - 1);
  }
  return text.length;
}

function regexEnd(text: string, start: number): number {
  let inClass = false;
  for (let index = start + 1; index < text.length; index++) {
    const character = text[index];
    if (character === "\\") index++;
    else if (character === "[") inClass = true;
    else if (character === "]") inClass = false;
    else if (character === "/" && !inClass) return index + 1;
    else if (character === "\n") break;
  }
  return -1;
}

function startsRegex(previous: Token | undefined): boolean {
  if (!previous) return true;
  if (previous.kind === "word") return BEFORE_REGEX.has(previous.text);
  return previous.kind === "punct" && ![")", "]", "}", "<"].includes(previous.text);
}

export function tokenize(text: string): Token[] {
  const tokens: Token[] = [];
  let previous: Token | undefined;
  const push = (kind: Token["kind"], start: number, end: number) => {
    const token = { kind, start, end, text: text.slice(start, end) };
    tokens.push(token);
    if (kind !== "comment") previous = token;
  };
  const word = /[A-Za-z0-9_$\u0080-￿]+/y;
  let index = 0;
  while (index < text.length) {
    const character = text[index] as string;
    const next = text[index + 1];
    let end = index + 1;
    if (/\s/.test(character)) {
      index = end;
      continue;
    }
    word.lastIndex = index;
    if (character === "/" && (next === "/" || next === "*")) {
      const close = next === "/" ? text.indexOf("\n", index) : text.indexOf("*/", index + 2);
      end = close === -1 ? text.length : close + (next === "/" ? 0 : 2);
      push("comment", index, end);
    } else if (character === '"' || character === "'") {
      const close = quotedEnd(text, index);
      end = close === -1 ? index + 1 : close;
      push(close === -1 ? "punct" : "string", index, end);
    } else if (character === "`") {
      end = templateEnd(text, index);
      push("string", index, end);
    } else if (word.test(text)) {
      end = word.lastIndex;
      push("word", index, end);
    } else if (
      character === "/" &&
      next !== ">" &&
      startsRegex(previous) &&
      regexEnd(text, index) !== -1
    ) {
      end = regexEnd(text, index);
      push("regex", index, end);
    } else {
      const two = text.slice(index, index + 2);
      end = index + (PUNCTUATION.includes(two) ? 2 : 1);
      push("punct", index, end);
    }
    index = end;
  }
  return tokens;
}

const AXIOS_METHODS = new Set(["get", "post", "put", "patch", "delete"]);

const isMember = (token: Token | undefined): boolean => token?.text === "." || token?.text === "?.";

/** The index of the bracket that closes the one opened at `open`, or -1. */
function closing(tokens: readonly Token[], open: number): number {
  let depth = 0;
  for (let index = open; index < tokens.length; index++) {
    const { kind, text } = tokens[index] as Token;
    if (kind !== "punct") continue;
    if (text === "(" || text === "[" || text === "{") depth++;
    else if ((text === ")" || text === "]" || text === "}") && --depth === 0) return index;
  }
  return -1;
}

/** The method `fetch` sends with these options, or null when they do not say it in plain sight. */
function optionsMethod(tokens: readonly Token[], open: number): string | null {
  const end = closing(tokens, open);
  if (end === -1 || ![",", ")"].includes(tokens[end + 1]?.text ?? "")) return null;
  let method = "GET";
  let seen = false;
  let depth = 0;
  for (let index = open + 1; index < end; index++) {
    const { kind, text } = tokens[index] as Token;
    const startsEntry = depth === 0 && (index === open + 1 || tokens[index - 1]?.text === ",");
    if (kind === "punct" && (text === "(" || text === "[" || text === "{")) depth++;
    else if (kind === "punct" && (text === ")" || text === "]" || text === "}")) depth--;
    // A spread or a computed key may carry any method.
    if (!startsEntry) continue;
    if (text === "." || text === "[") return null;
    if (text.replace(/^["']|["']$/g, "") !== "method") continue;
    const value = tokens[index + 2];
    const after = tokens[index + 3]?.text;
    if (seen || tokens[index + 1]?.text !== ":" || (after !== "," && after !== "}")) return null;
    if (value?.kind !== "string" || !/^["'][A-Za-z]+["']$/.test(value.text)) return null;
    method = value.text.slice(1, -1).toUpperCase();
    seen = true;
  }
  return method;
}

/**
 * The HTTP method, when the string at `index` is the first argument of `fetch(` or of `axios.get|post|put|patch|delete(`
 * and nothing is joined to it; otherwise null. `tokens` carry no comments.
 */
export function directCallMethod(tokens: readonly Token[], index: number): string | null {
  const next = tokens[index + 1]?.text;
  if (tokens[index - 1]?.text !== "(" || (next !== ")" && next !== ",")) return null;
  const callee = tokens[index - 2]?.text ?? "";
  const before = tokens[index - 3];
  if (callee === "fetch") {
    if (isMember(before) || before?.text === "new" || before?.text === "function") return null;
    if (next === ")" || tokens[index + 2]?.text === ")") return "GET";
    return tokens[index + 2]?.text === "{" ? optionsMethod(tokens, index + 2) : null;
  }
  const axios = before?.text === "." && tokens[index - 4]?.text === "axios";
  return axios && AXIOS_METHODS.has(callee) && !isMember(tokens[index - 5])
    ? callee.toUpperCase()
    : null;
}

/** True when `tokens[index]` starts `import axios from "axios"`, with or without named imports. */
function isAxiosImport(tokens: readonly Token[], index: number): boolean {
  if (tokens[index - 1]?.text !== "import") return false;
  let next = index + 1;
  if (tokens[next]?.text === "," && tokens[next + 1]?.text === "{")
    next = closing(tokens, next + 1) + 1;
  return tokens[next]?.text === "from" && /^["']axios["']$/.test(tokens[next + 1]?.text ?? "");
}

/**
 * True when every use of `name` in this file is a call, a property or a type query, or the import of the `axios` package.
 * Anything else may declare or shadow it, and then a call of that name is not known to be the real one.
 */
export function isUntouched(tokens: readonly Token[], name: "fetch" | "axios"): boolean {
  return tokens.every((token, index) => {
    if (token.kind !== "word" || token.text !== name) return true;
    const before = tokens[index - 1];
    if (isMember(before) || before?.text === "typeof") return true;
    const next = tokens[index + 1]?.text;
    if (name === "axios") {
      if (next === "." || isAxiosImport(tokens, index)) return true;
    }
    if (next !== "(" || before?.text === "function") return false;
    // `fetch(url) {` and `fetch(url): Type` declare a method.
    const after = tokens[closing(tokens, index + 1) + 1]?.text;
    return after !== "{" && (after !== ":" || before?.text === "?");
  });
}

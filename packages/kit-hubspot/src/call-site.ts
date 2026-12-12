// Answers one question for `check --fix`: is this string handed straight to a request call? A small JavaScript and TypeScript
// tokenizer, not a parser: whatever it cannot make sense of is simply not recognized, so nothing gets rewritten there.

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

/** Callees that send a request. */
const VERB =
  /^(\$?fetch|axios|got|ky|get|post|put|patch|delete|del|head|request|call|send|paginate)$/i;
const NAMED = /fetch|request|hubspot/i;
/** What a method call may be made on: `map.get(path)` or `headers.get(name)` send nothing. */
const CLIENT = /(hubspot|hubapi|http|client|api|axios|got|ky|sdk|crm)$|^(hs|hub|this|self)$/i;
/** Declaring a route or a mock of one is not calling it. */
const SERVER = /^(app|server|fastify|express|hono|srv|r)$|router|route|mock|stub|fake|nock/i;

/** Walking back from `from`, the index of the unmatched opening bracket, or -1. */
function openerBefore(tokens: readonly Token[], from: number): number {
  let depth = 0;
  for (let index = from; index >= 0; index--) {
    const { kind, text } = tokens[index] as Token;
    if (kind !== "punct") continue;
    if (text === ")" || text === "]" || text === "}") depth++;
    else if (text === "(" || text === "[" || text === "{") {
      if (depth === 0) return index;
      depth--;
    }
  }
  return -1;
}

/** Skips a `<...>` of type arguments that ends at `from`. */
function beforeTypeArguments(tokens: readonly Token[], from: number): number {
  if (tokens[from]?.text !== ">") return from;
  let depth = 0;
  for (let index = from; index >= 0; index--) {
    const { text } = tokens[index] as Token;
    if (text === ">") depth++;
    else if (text === "<" && --depth === 0) return index - 1;
  }
  return -1;
}

/** What creates a server or a router: its `get` declares a route, whatever the variable is called. */
const SERVER_FACTORY = /^(express|Router|fastify|Hono|Elysia|Koa)$/;

/** True when this file assigns `name` from a server or router factory. */
function isServerHere(tokens: readonly Token[], name: string): boolean {
  return tokens.some((token, index) => {
    if (token.text !== name || tokens[index + 1]?.text !== "=") return false;
    let next = index + 2;
    if (tokens[next]?.text === "new") next++;
    while (tokens[next + 1]?.text === ".") next += 2;
    return SERVER_FACTORY.test(tokens[next]?.text ?? "") && tokens[next + 1]?.text === "(";
  });
}

function sendsRequest(tokens: readonly Token[], open: number): boolean {
  let index = beforeTypeArguments(tokens, open - 1);
  if (tokens[index]?.text === "?.") index--;
  const callee = tokens[index];
  if (callee?.kind !== "word" || !(VERB.test(callee.text) || NAMED.test(callee.text))) return false;
  const receiver: string[] = [];
  while (tokens[index - 1]?.text === "." || tokens[index - 1]?.text === "?.") {
    const owner = tokens[index - 2];
    // The result of a call (`supertest(app).get`) may be anything.
    if (owner?.kind !== "word") return false;
    receiver.unshift(owner.text);
    index -= 2;
  }
  const before = tokens[index - 1]?.text;
  if (before === "new" || before === "function") return false;
  const last = receiver.at(-1);
  if (last === undefined) return true;
  return (
    CLIENT.test(last) && !receiver.some((part) => SERVER.test(part)) && !isServerHere(tokens, last)
  );
}

/** True when a function is passed after `from` in the same argument list: a route or mock handler. */
function takesHandler(tokens: readonly Token[], from: number): boolean {
  let depth = 0;
  for (let index = from; index < tokens.length; index++) {
    const { kind, text } = tokens[index] as Token;
    if (kind === "word" && text === "function" && depth === 0) return true;
    if (kind !== "punct" && kind !== "word") continue;
    if (text === "(" || text === "[" || text === "{") depth++;
    else if (text === ")" || text === "]" || text === "}") {
      if (depth === 0) return false;
      depth--;
    } else if (text === "=>" && depth === 0) return true;
  }
  return false;
}

/**
 * True when the string token at `index` is a whole argument of a request call, or the `url` or `path` of an object that is
 * one. `tokens` carry no comments.
 */
export function isRequestArgument(tokens: readonly Token[], index: number): boolean {
  let first = index;
  let last = index;
  const key = tokens[index - 2]?.text.replace(/^["']|["']$/g, "");
  if (tokens[index - 1]?.text === ":" && /^(url|path|endpoint)$/.test(key ?? "")) {
    const brace = openerBefore(tokens, index - 3);
    if (tokens[brace]?.text !== "{" || ![",", "}"].includes(tokens[index + 1]?.text ?? ""))
      return false;
    first = brace;
    let depth = 0;
    for (last = brace; last < tokens.length; last++) {
      const { text } = tokens[last] as Token;
      if (text === "{") depth++;
      else if (text === "}" && --depth === 0) break;
    }
  }
  const before = tokens[first - 1]?.text;
  const after = tokens[last + 1]?.text;
  if ((before !== "(" && before !== ",") || (after !== "," && after !== ")")) return false;
  const open = before === "(" ? first - 1 : openerBefore(tokens, first - 2);
  return (
    tokens[open]?.text === "(" && sendsRequest(tokens, open) && !takesHandler(tokens, last + 1)
  );
}

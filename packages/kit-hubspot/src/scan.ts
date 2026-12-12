// Finds HubSpot API paths that lose support in one source file, and rewrites the ones proven safe. Works on text: template
// literals keep their variables, and nothing but the matched path is ever reported (the rest of a line may hold secrets).
import { isRequestArgument, tokenize, type Token } from "./call-site.ts";
import { moveVersion, planMigration, type MigrationVerdict } from "./migration.ts";
import { MIGRATION_ROWS } from "./migration-table.ts";
import { endsWithin, versionEnd, WARN_MONTHS, type VersionEnd } from "./versions.ts";

export interface PathMatch {
  /** 1-based. */
  line: number;
  /** The path with `{}` for variables and without its query string. */
  path: string;
  version: string;
  end: VersionEnd;
  /** `indirect`: proven identical, but written in a place `--fix` does not rewrite. */
  verdict: MigrationVerdict | "ending" | "indirect";
  replacement: string | null;
  note: string | null;
  /** Position of the path in the file and the text that would replace it, for an `identical` path. */
  start: number;
  stop: number;
  rewrite: string | null;
}

export interface FileScan {
  matches: PathMatch[];
  /** Things the scan cannot read: versions built at runtime, the official SDK. */
  blindSpots: { line: number; text: string }[];
  /** Matches silenced by `kit-hubspot-ignore`. */
  ignored: number;
}

/** Legacy families the public catalog does not describe. */
const EXTRA_ROOTS = [
  "analytics",
  "broadcast",
  "calendar",
  "companies",
  "contacts",
  "content",
  "crm-associations",
  "crm-objects",
  "crm-pipelines",
  "deals",
  "email",
  "engagements",
  "filemanager",
  "form-integrations",
  "forms",
  "integrations",
  "owners",
  "pipelines",
  "properties",
  "submissions",
];
/** Roots no other API is likely to use: a path the specs know under one is reported even without other evidence. */
const DISTINCTIVE = new Set(["crm", "crm-object-schemas", "conversations"]);

let roots: Set<string> | undefined;
const knownRoots = (): Set<string> =>
  (roots ??= new Set([
    ...EXTRA_ROOTS,
    ...MIGRATION_ROWS.map(([legacy]) => legacy.split("/")[1] as string),
  ]));

const MENTIONS_HUBSPOT = /hubspot|hubapi|hsforms/i;
/** A literal host right before the path, and the hosts whose paths are HubSpot's (or a local stand-in). */
const HOST = /\/\/([^/\s"'`]*)$/;
const HUBSPOT_HOST =
  /(^|\.)(hubapi|hubspot|hsforms)\.(com|net)(:\d+)?$|^(localhost|127\.0\.0\.1)(:\d+)?$/i;
/** A variable that holds a base URL; any other may hold a path segment. */
const BASE_VARIABLE =
  /^\$\{\s*(?:[\w$]+\.)*[\w$]*(hubspot|hubapi|base|url|host|origin)[\w$]*\s*\}$/i;
const IGNORE = "kit-hubspot-ignore";
/** The only languages `--fix` rewrites: the ones whose calls it can read. */
const REWRITABLE = /\.[cm]?[jt]sx?$/;
const VERSION = /\/(v[1-4]|20\d{2}-(?:0[1-9]|1[0-2]))(?![A-Za-z0-9_-])/g;
const BEFORE = /(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+$/;
const PATH_CHARACTER = /[A-Za-z0-9_.~%-]/;
const RUNTIME_VERSION =
  /\b(crm|conversations|marketing|cms|files|settings|automation|events|communication-preferences)\/(?:v\$\{|\$\{(?:[^}]*version[^}]*|\s*(?:\w+\.)*(?:api_?)?v(?:er)?\s*)\})/i;
/** A path cut right after its root and joined to the rest: whatever version follows is out of sight. */
const JOINED_PATH = /\b(crm|conversations)\/["'`]\s*(?:\+|\.concat\()/i;
const IN_REGEX =
  /\b(crm|conversations|marketing|cms|files|settings|automation|events)\\\/v[1-4](?![A-Za-z0-9_])/;
const SDK = /(?:from\s*|require\(\s*|import\(\s*)["']@hubspot\/api-client["']/;

interface Segment {
  /** As written in the file, with its `${...}`. */
  raw: string;
  /** `{}` for a variable; a mix of text and variable is kept as `{mixed}` and never rewritten. */
  normalized: string;
}

/** The end of a `${...}` starting at `start`, counting nested braces. */
function closingBrace(text: string, start: number): number {
  let depth = 0;
  for (let index = start; index < text.length && index < start + 200; index++) {
    if (text[index] === "{") depth++;
    else if (text[index] === "}" && --depth === 0) return index + 1;
    else if (text[index] === "\n") break;
  }
  return -1;
}

/** Reads the segments that follow the version, from `index`. */
function readSegments(
  text: string,
  index: number,
): { segments: Segment[]; stop: number; slash: boolean } {
  const segments: Segment[] = [];
  let position = index;
  let slash = false;
  while (text[position] === "/") {
    let cursor = position + 1;
    let variables = 0;
    let literal = "";
    for (;;) {
      const character = text[cursor] ?? "";
      const interpolated = character === "$" && text[cursor + 1] === "{";
      const braced = character === "{" || (character === ":" && cursor === position + 1);
      if (interpolated || character === "{") {
        const end = closingBrace(text, interpolated ? cursor + 1 : cursor);
        if (end === -1) break;
        variables++;
        cursor = end;
      } else if (braced) {
        // `:id`, as routers and docs write a variable.
        const name = /^:[A-Za-z_]\w*/.exec(text.slice(cursor, cursor + 40))?.[0];
        if (!name) break;
        variables++;
        cursor += name.length;
      } else if (PATH_CHARACTER.test(character)) {
        literal += character;
        cursor++;
      } else break;
    }
    // A sentence ending in a comment is not part of the path.
    const trailingDots = literal.length - literal.replace(/\.+$/, "").length;
    cursor -= trailingDots;
    literal = literal.slice(0, literal.length - trailingDots);
    if (cursor === position + 1) {
      slash = true;
      position = cursor;
      break;
    }
    const raw = text.slice(position + 1, cursor);
    segments.push({
      raw,
      normalized: variables === 0 ? literal : variables === 1 && literal === "" ? "{}" : "{mixed}",
    });
    position = cursor;
  }
  return { segments, stop: position, slash };
}

/** The path characters that end `before`. */
const pathTail = (before: string): string => /[A-Za-z0-9_.~%/-]*$/.exec(before)?.[0] ?? "";

/** What precedes the root of a path inside its literal: nothing, a host, a variable or another segment. */
function prefixOf(before: string): "none" | "hubspot-host" | "other-host" | "base" | "segment" {
  const host = HOST.exec(before)?.[1];
  if (host !== undefined) return HUBSPOT_HOST.test(host) ? "hubspot-host" : "other-host";
  const variable = /\$\{[^{}]*\}$/.exec(before)?.[0];
  if (variable) return BASE_VARIABLE.test(variable) ? "base" : "segment";
  return /[A-Za-z0-9_.~%}-]$/.test(before) ? "segment" : "none";
}

interface Source {
  /** Tokens without comments, and the comments. Empty for a language `--fix` does not rewrite. */
  code: Token[];
  comments: Token[];
  rewritable: boolean;
  /** Something besides a comment says this file talks to HubSpot. */
  mentions: boolean;
}

function readSource(text: string, file: string): Source {
  const rewritable = REWRITABLE.test(file);
  const tokens = rewritable ? tokenize(text) : [];
  const code = tokens.filter((token) => token.kind !== "comment");
  return {
    rewritable,
    code,
    comments: tokens.filter((token) => token.kind === "comment"),
    mentions:
      MENTIONS_HUBSPOT.test(file) ||
      (rewritable
        ? code.some((token) => MENTIONS_HUBSPOT.test(token.text))
        : MENTIONS_HUBSPOT.test(text)),
  };
}

const containing = (tokens: readonly Token[], position: number): number =>
  tokens.findIndex((token) => token.start <= position && position < token.end);

/** Why an identical path written here is left to a person, or null when `--fix` may rewrite it. */
function keptBecause(
  source: Source,
  span: { start: number; stop: number },
  prefix: ReturnType<typeof prefixOf>,
): string | null {
  if (!source.rewritable) return "only JavaScript and TypeScript are rewritten";
  if (containing(source.comments, span.start) !== -1) return "it is in a comment";
  if (prefix === "segment") return "something else precedes it in the path";
  if (prefix !== "hubspot-host" && !source.mentions)
    return "nothing in this file says it calls HubSpot";
  const index = containing(source.code, span.start);
  const token = source.code[index];
  if (!token || token.kind !== "string" || span.stop > token.end - 1)
    return "it is not a complete string";
  const lead = token.text.slice(1, span.start - token.start);
  const rest = token.text.slice(span.stop - token.start, -1);
  const host = HOST.exec(lead)?.[1];
  const wholeLead =
    lead === "" || BASE_VARIABLE.test(lead) || (!!host && lead.endsWith(`//${host}`));
  if (!wholeLead || (rest !== "" && !/^[?#]/.test(rest))) return "it is only part of a string";
  return isRequestArgument(source.code, index)
    ? null
    : "it is not passed straight to a request call";
}

/** Every HubSpot path of `text` that is legacy or on a date version near its end. */
export function scanText(text: string, file: string, now: number): FileScan {
  const matches: PathMatch[] = [];
  const blindSpots: FileScan["blindSpots"] = [];
  let ignored = 0;
  const lines = text.split("\n");
  const silenced = (line: number) =>
    lines[line - 1]?.includes(IGNORE) || lines[line - 2]?.includes(IGNORE);
  let source: Source | undefined;
  let line = 1;
  let counted = 0;
  const lineOf = (index: number): number => {
    for (; counted < index; counted++) if (text[counted] === "\n") line++;
    return line;
  };
  for (const found of text.matchAll(VERSION)) {
    const version = found[1] as string;
    const at = found.index;
    const window = text.slice(Math.max(0, at - 120), at);
    const segmentsBefore = BEFORE.exec(window)?.[0].split("/") ?? [];
    const known = knownRoots();
    const rootAt = segmentsBefore.findIndex((segment) => known.has(segment));
    if (rootAt === -1) continue;
    const prefix = segmentsBefore.slice(rootAt);
    let start = at - prefix.join("/").length;
    // `cdn.files` or `my-crm` is another word, not the root of a path.
    if (/[A-Za-z0-9_.-]/.test(text[start - 1] ?? "")) continue;
    if (text[start - 1] === "/") start--;
    const lead = text.slice(Math.max(0, start - 120), start);
    const leadKind = prefixOf(lead);
    // Another vendor's host, or a route of this app (`/api/crm/...`) that only looks like HubSpot's.
    if (leadKind === "other-host") continue;
    // Only the segments themselves count: a comment or a name next to the string says nothing about them.
    if (leadKind === "segment" && !lead.endsWith("}") && !MENTIONS_HUBSPOT.test(pathTail(lead)))
      continue;
    const end = versionEnd(version);
    const legacy = version.startsWith("v");
    if (!end || (!legacy && !endsWithin(end, WARN_MONTHS, now))) continue;
    const { segments, stop, slash } = readSegments(text, at + found[0].length);
    const all: Segment[] = [
      ...prefix.map((part) => ({ raw: part, normalized: part })),
      { raw: version, normalized: version },
      ...segments,
    ];
    const path = `/${all.map((segment) => segment.normalized).join("/")}`;
    // A concatenation or a trailing slash before the closing quote: the code appends to it.
    const after = text.slice(stop, stop + 40);
    const appended = /^["'`]\s*(\+|\.concat\()/.test(after) || (slash && /^["'`]/.test(after));
    const plan = planMigration(path, { open: appended });
    source ??= readSource(text, file);
    if (leadKind !== "hubspot-host" && !source.mentions) {
      // With nothing else to go by: a root of HubSpot's own, on a date version or on a path its specs know.
      if (!DISTINCTIVE.has(prefix[0] as string) || (legacy && plan.verdict === "unverified"))
        continue;
    }
    const number = lineOf(at);
    if (silenced(number)) {
      ignored++;
      continue;
    }
    const base = { line: number, path, version, end, start, stop };
    if (!legacy) {
      matches.push({
        ...base,
        verdict: "ending",
        replacement: null,
        note: "move to the current date version",
        rewrite: null,
      });
      continue;
    }
    let verdict: PathMatch["verdict"] = plan.verdict;
    let { note } = plan;
    let rewrite: string | null = null;
    if (verdict === "identical" && plan.move) {
      const kept = keptBecause(source, { start, stop }, leadKind);
      if (kept) {
        verdict = "indirect";
        note = `same request and response, but ${kept}: change it by hand`;
      } else {
        const moved = moveVersion(
          all.map((segment) => segment.raw),
          (raw) => raw === version,
          plan.move.version,
          plan.move.position,
        );
        rewrite = `${text[start] === "/" ? "/" : ""}${moved.join("/")}${slash ? "/" : ""}`;
      }
    }
    matches.push({ ...base, verdict, replacement: plan.replacement, note, rewrite });
  }
  lines.forEach((content, index) => {
    const spots: string[] = [];
    const runtime = RUNTIME_VERSION.exec(content) ?? JOINED_PATH.exec(content);
    if (runtime) {
      source ??= readSource(text, file);
      if (source.mentions || DISTINCTIVE.has((runtime[1] as string).toLowerCase()))
        spots.push("an API path or version built at runtime");
    }
    if (IN_REGEX.test(content))
      spots.push("a legacy path inside a regular expression: update it by hand");
    if (SDK.test(content))
      spots.push("the @hubspot/api-client SDK builds its own paths: check the version it calls");
    if (spots.length === 0 || silenced(index + 1)) return;
    for (const spot of spots) blindSpots.push({ line: index + 1, text: spot });
  });
  return { matches, blindSpots, ignored };
}

/** `text` with every proven rewrite applied. */
export function applyRewrites(text: string, matches: readonly PathMatch[]): string {
  let result = text;
  for (const match of [...matches].sort((a, b) => b.start - a.start))
    if (match.rewrite !== null)
      result = `${result.slice(0, match.start)}${match.rewrite}${result.slice(match.stop)}`;
  return result;
}

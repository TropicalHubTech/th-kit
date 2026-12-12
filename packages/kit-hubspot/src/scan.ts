// Finds HubSpot API paths that lose support in one source file. Works on text: template literals keep their variables, and
// nothing but the matched path is ever reported (the rest of a line may hold secrets).
import { planMigration, type MigrationVerdict } from "./migration.ts";
import { MIGRATION_ROWS } from "./migration-table.ts";
import { endsWithin, versionEnd, WARN_MONTHS, type VersionEnd } from "./versions.ts";

export interface PathMatch {
  /** 1-based. */
  line: number;
  /** The path with `{}` for variables and without its query string. */
  path: string;
  version: string;
  end: VersionEnd;
  /** `ending`: a date version close to its end. */
  verdict: MigrationVerdict | "ending";
  /** The date-based path, with `{}` for variables; null when the specs offer none. */
  replacement: string | null;
  /** Why the verdict, and what to look at. */
  reason: string;
  /** Operations under the path that are not the same in the date-based version: check them where code appends to it. */
  changedBelow: string[];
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
let roots: Set<string> | undefined;
const knownRoots = (): Set<string> =>
  (roots ??= new Set([
    ...EXTRA_ROOTS,
    ...MIGRATION_ROWS.map(([legacy]) => legacy.split("/")[1] as string),
  ]));

/** A URL written out, host and all, at the end of what precedes a path. A variable anywhere in it means no match. */
const LITERAL_HOST = /https?:\/\/([A-Za-z0-9.-]+(?::\d+)?)(?:\/[A-Za-z0-9_.~%-]*)*$/;
/** HubSpot's hosts, and the ones that stand in for them locally. */
const HUBSPOT_HOST =
  /(^|\.)(hubapi|hubspot|hsforms)\.(com|net)(:\d+)?$|^(localhost|127\.0\.0\.1)(:\d+)?$/i;
const IGNORE = "kit-hubspot-ignore";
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
  /** `{}` for a variable; a mix of text and variable is kept as `{mixed}`, which no table row accepts. */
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

/** The only thing besides an ignore comment that says a path is not HubSpot's: a literal host of someone else. */
function onAnotherHost(before: string): boolean {
  const host = LITERAL_HOST.exec(before)?.[1];
  return host !== undefined && !HUBSPOT_HOST.test(host);
}

/** Every HubSpot path of `text` that is legacy or on a date version near its end. */
export function scanText(text: string, now: number): FileScan {
  const matches: PathMatch[] = [];
  const blindSpots: FileScan["blindSpots"] = [];
  let ignored = 0;
  const lines = text.split("\n");
  const silenced = (line: number) =>
    lines[line - 1]?.includes(IGNORE) || lines[line - 2]?.includes(IGNORE);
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
    if (onAnotherHost(text.slice(Math.max(0, start - 200), start))) continue;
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
    const number = lineOf(at);
    if (silenced(number)) {
      ignored++;
      continue;
    }
    const base = { line: number, path, version, end };
    if (!legacy) {
      const reason = "move to the current date version";
      matches.push({ ...base, verdict: "ending", replacement: null, reason, changedBelow: [] });
      continue;
    }
    const { verdict, replacement, reason, changedBelow } = plan;
    matches.push({ ...base, verdict, replacement, reason, changedBelow });
  }
  lines.forEach((content, index) => {
    const spots: string[] = [];
    const runtime = RUNTIME_VERSION.exec(content) ?? JOINED_PATH.exec(content);
    if (runtime && !onAnotherHost(content.slice(0, runtime.index)))
      spots.push("an API path or version built at runtime");
    if (IN_REGEX.test(content))
      spots.push("a legacy path inside a regular expression: update it by hand");
    if (SDK.test(content))
      spots.push("the @hubspot/api-client SDK builds its own paths: check the version it calls");
    if (spots.length === 0 || silenced(index + 1)) return;
    for (const spot of spots) blindSpots.push({ line: index + 1, text: spot });
  });
  return { matches, blindSpots, ignored };
}

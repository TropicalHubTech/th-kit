// Finds HubSpot API paths that lose support in one source file, and rewrites the ones proven safe. Works on text: template
// literals keep their variables, and nothing but the matched path is ever reported (the rest of a line may hold secrets).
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
  verdict: MigrationVerdict | "ending";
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
/** Roots no other API is likely to use: reported even in a file that never mentions HubSpot. */
const DISTINCTIVE = new Set([
  "crm",
  "crm-associations",
  "crm-object-schemas",
  "crm-objects",
  "crm-pipelines",
  "conversations",
]);

let roots: Set<string> | undefined;
const knownRoots = (): Set<string> =>
  (roots ??= new Set([
    ...EXTRA_ROOTS,
    ...MIGRATION_ROWS.map(([legacy]) => legacy.split("/")[1] as string),
  ]));

const MENTIONS_HUBSPOT = /hubspot|hubapi|hsforms/i;
/** A literal host right before the path, and the hosts whose paths are HubSpot's (or a local stand-in). */
const HOST = /https?:\/\/([^/\s"'`$]+)$/i;
const HUBSPOT_HOST =
  /(^|\.)(hubapi|hubspot|hsforms)\.(com|net)(:\d+)?$|^(localhost|127\.0\.0\.1)(:\d+)?$/i;
const VERSION = /\/(v[1-4]|20\d{2}-(?:0[1-9]|1[0-2]))(?![A-Za-z0-9_-])/g;
const BEFORE = /(?:([A-Za-z0-9_-]+)\/)?([A-Za-z0-9_-]+)$/;
const PATH_CHARACTER = /[A-Za-z0-9_.~%-]/;
const RUNTIME_VERSION =
  /\b(crm|conversations|marketing|cms|files|settings|automation|events|communication-preferences)\/(?:v\$\{|\$\{[^}]*version[^}]*\})/i;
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

/** True when the code may append more to this literal, so every operation under the path counts. */
function isOpen(text: string, start: number, stop: number, slash: boolean): boolean {
  const after = text.slice(stop, stop + 40);
  if (slash && /^["'`]/.test(after)) return true;
  if (/^["'`]\s*(\+|\.concat\()/.test(after)) return true;
  const lineStart = text.lastIndexOf("\n", start) + 1;
  const before = text.slice(lineStart, start);
  const quote = Math.max(before.lastIndexOf('"'), before.lastIndexOf("'"), before.lastIndexOf("`"));
  if (quote === -1) return false;
  const head = before.slice(0, quote);
  const declared = /(export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=;]+)?=\s*$/.exec(
    head,
  );
  if (declared?.[1]) return true;
  // A variable, or a property or field holding the path (`{ deals: "..." }`, `this.base = "..."`).
  const stored = declared?.[2] ?? /([A-Za-z_$][\w$]*)\s*[:=]\s*$/.exec(head)?.[1];
  if (!stored) return false;
  const name = stored.replace(/\$/g, "\\$");
  // Only what follows the value extends it: `${host}${path}` prefixes a path, `${path}/x` and `path + x` append to it.
  const inTemplate = `\\$\\{(?:[\\w$]+\\??\\.)*${name}\\}(?:/|\\$\\{)`;
  const concatenated = `\\b${name}\\s*(?:\\+|\\.concat\\()`;
  return new RegExp(`${inTemplate}|${concatenated}`).test(text);
}

/** Every HubSpot path of `text` that is legacy or on a date version near its end. */
export function scanText(text: string, file: string, now: number): FileScan {
  const matches: PathMatch[] = [];
  const blindSpots: FileScan["blindSpots"] = [];
  const mentions = MENTIONS_HUBSPOT.test(file) || MENTIONS_HUBSPOT.test(text);
  let line = 1;
  let counted = 0;
  const lineOf = (index: number): number => {
    for (; counted < index; counted++) if (text[counted] === "\n") line++;
    return line;
  };
  for (const found of text.matchAll(VERSION)) {
    const version = found[1] as string;
    const at = found.index;
    const before = BEFORE.exec(text.slice(Math.max(0, at - 80), at));
    if (!before) continue;
    const [, second, first] = before as unknown as [string, string | undefined, string];
    const known = knownRoots();
    const prefix =
      second && known.has(second) ? [second, first] : known.has(first) ? [first] : null;
    if (!prefix) continue;
    const joined = prefix.join("/");
    let start = at - joined.length;
    // `cdn.files` or `my-crm` is another word, not the root of a path.
    if (/[A-Za-z0-9_.-]/.test(text[start - 1] ?? "")) continue;
    if (text[start - 1] === "/") start--;
    // Another vendor's `/files/v3` is not ours to report, let alone rewrite.
    const host = HOST.exec(text.slice(Math.max(0, start - 120), start))?.[1];
    if (host && !HUBSPOT_HOST.test(host)) continue;
    const root = prefix[0] as string;
    const legacy = version.startsWith("v");
    if (!mentions && !DISTINCTIVE.has(root)) continue;
    const end = versionEnd(version);
    if (!end) continue;
    if (!legacy && !endsWithin(end, WARN_MONTHS, now)) continue;
    const { segments, stop, slash } = readSegments(text, at + found[0].length);
    const all: Segment[] = [
      ...prefix.map((part) => ({ raw: part, normalized: part })),
      { raw: version, normalized: version },
      ...segments,
    ];
    const path = `/${all.map((segment) => segment.normalized).join("/")}`;
    const base = { line: lineOf(at), path, version, end, start, stop };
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
    const plan = planMigration(path, { open: isOpen(text, start, stop, slash) });
    let rewrite: string | null = null;
    if (plan.verdict === "identical" && plan.move) {
      const moved = moveVersion(
        all.map((segment) => segment.raw),
        (raw) => raw === version,
        plan.move.version,
        plan.move.position,
      );
      rewrite = `${text[start] === "/" ? "/" : ""}${moved.join("/")}${slash ? "/" : ""}`;
    }
    matches.push({
      ...base,
      verdict: plan.verdict,
      replacement: plan.replacement,
      note: plan.note,
      rewrite,
    });
  }
  const lines = text.split("\n");
  lines.forEach((content, index) => {
    if (RUNTIME_VERSION.test(content))
      blindSpots.push({ line: index + 1, text: "an API version built at runtime" });
    if (IN_REGEX.test(content))
      blindSpots.push({
        line: index + 1,
        text: "a legacy path inside a regular expression: update it by hand",
      });
    if (SDK.test(content))
      blindSpots.push({
        line: index + 1,
        text: "the @hubspot/api-client SDK builds its own paths: check the version it calls",
      });
  });
  return { matches, blindSpots };
}

/** `text` with every proven rewrite applied. */
export function applyRewrites(text: string, matches: readonly PathMatch[]): string {
  let result = text;
  for (const match of [...matches].sort((a, b) => b.start - a.start))
    if (match.rewrite !== null)
      result = `${result.slice(0, match.start)}${match.rewrite}${result.slice(match.stop)}`;
  return result;
}

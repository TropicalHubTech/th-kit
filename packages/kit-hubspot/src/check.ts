// `kit-hubspot check`: scans directories for HubSpot paths that lose support. Scanning never writes; `fix` rewrites only
// literal `fetch` and `axios` calls on HubSpot's host that are proven to keep the same request and response.
import { readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { basename, extname, join, relative, resolve, sep } from "node:path";
import { applyRewrites, scanText, type PathMatch } from "./scan.ts";

const SKIPPED_DIRECTORIES = new Set([
  ".git",
  ".next",
  ".turbo",
  ".cache",
  ".venv",
  "__pycache__",
  "build",
  "coverage",
  "dist",
  "node_modules",
  "out",
  "vendor",
]);
const EXTENSIONS = new Set([
  ".cjs",
  ".cs",
  ".cts",
  ".go",
  ".java",
  ".js",
  ".json",
  ".jsx",
  ".mjs",
  ".mts",
  ".php",
  ".py",
  ".rb",
  ".sh",
  ".svelte",
  ".toml",
  ".ts",
  ".tsx",
  ".vue",
  ".yaml",
  ".yml",
]);
const LOCKFILES = new Set(["bun.lock", "composer.lock", "package-lock.json", "pnpm-lock.yaml"]);
const MAX_BYTES = 2 * 1024 * 1024;
const TEST_PATH = /(^|\/)(__tests__|__mocks__|e2e|fixtures|tests?)\/|\.(test|spec)\.[a-z]+$/;

export interface Finding extends Omit<PathMatch, "start" | "stop" | "rewrite"> {
  file: string;
  test: boolean;
  fixed: boolean;
}

export interface CheckReport {
  findings: Finding[];
  blindSpots: { file: string; line: number; text: string }[];
  filesScanned: number;
  /** What was not read, and why. */
  skipped: { file: string; reason: string }[];
  /** Matches silenced by `kit-hubspot-ignore`. */
  ignored: number;
  /** Files and folders left out by `exclude`. */
  excluded: number;
}

export interface CheckOptions {
  fix?: boolean;
  now?: number;
  /** Paths or globs (`*`, `**`, `?`) to leave out, relative to a scanned root or to the working directory. */
  exclude?: readonly string[];
}

const scannable = (name: string): boolean =>
  (EXTENSIONS.has(extname(name)) || name === ".env.example") && !LOCKFILES.has(name);

interface Walk {
  /** Real paths of the roots: a link that stays inside them leads nowhere new. */
  roots: string[];
  skipped: CheckReport["skipped"];
  /** True, and counted, when the path is left out. */
  excludes: (path: string) => boolean;
}

/** A path or glob as a test of a whole path, everything under it included. */
function pathPattern(pattern: string): RegExp {
  const source = pattern
    .replace(/\/+$/, "")
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*\*\/|\*\*|\*|\?/g, (wildcard) => {
      if (wildcard === "**/") return "(?:.*/)?";
      if (wildcard === "**") return ".*";
      return wildcard === "*" ? "[^/]*" : "[^/]";
    });
  return new RegExp(`^${source}(?:/.*)?$`);
}

const posix = (path: string): string => path.split(sep).join("/");

function isInside(target: string, roots: readonly string[]): boolean {
  return roots.some((root) => {
    if (target === root) return true;
    if (!target.startsWith(`${root}${sep}`)) return false;
    return !relative(root, target)
      .split(sep)
      .some((part) => SKIPPED_DIRECTORIES.has(part));
  });
}

/** A link inside the tree is not followed (it can loop): it is reported when it leads to code that is not scanned anyway. */
function checkLink(path: string, walk: Walk): void {
  let target: string;
  let directory: boolean;
  try {
    target = realpathSync(path);
    directory = statSync(target).isDirectory();
  } catch {
    return; // Dangling: there is nothing to read.
  }
  const name = basename(path);
  if (directory ? SKIPPED_DIRECTORIES.has(name) : !scannable(name)) return;
  if (!isInside(target, walk.roots))
    walk.skipped.push({
      file: path,
      reason: "a symbolic link that leads outside what was scanned",
    });
}

function* filesIn(directory: string, walk: Walk): Generator<string> {
  for (const entry of readdirSync(directory, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name),
  )) {
    const child = join(directory, entry.name);
    if (walk.excludes(child)) continue;
    if (entry.isSymbolicLink()) checkLink(child, walk);
    else if (entry.isDirectory()) {
      if (!SKIPPED_DIRECTORIES.has(entry.name)) yield* filesIn(child, walk);
    } else if (entry.isFile() && scannable(entry.name)) yield child;
  }
}

/** The text of a file, or why it was not read. A file that is not UTF-8 would be damaged by writing it back. */
function readSource(file: string): { text: string } | { reason: string } {
  try {
    if (statSync(file).size > MAX_BYTES) return { reason: "larger than 2 MB" };
    const bytes = readFileSync(file);
    try {
      // `ignoreBOM` keeps a byte order mark in the text, so writing it back keeps it too.
      return { text: new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes) };
    } catch {
      return { reason: "not valid UTF-8" };
    }
  } catch {
    return { reason: "cannot be read" };
  }
}

/** Scans files and directories. Throws when one does not exist. */
export function check(paths: readonly string[], options: CheckOptions = {}): CheckReport {
  const now = options.now ?? Date.now();
  const report: CheckReport = {
    findings: [],
    blindSpots: [],
    filesScanned: 0,
    skipped: [],
    ignored: 0,
    excluded: 0,
  };
  const exclude = options.exclude ?? [];
  const relativePatterns = exclude.map(pathPattern);
  const absolutePatterns = exclude.map((pattern) => pathPattern(posix(resolve(pattern))));
  const roots = paths.map((path) => realpathSync(path));
  for (const root of paths) {
    const excludes = (path: string): boolean => {
      const inside = posix(relative(root, path));
      const whole = posix(resolve(path));
      const left =
        relativePatterns.some((pattern) => pattern.test(inside)) ||
        absolutePatterns.some((pattern) => pattern.test(whole));
      if (left) report.excluded++;
      return left;
    };
    const walk: Walk = { roots, skipped: report.skipped, excludes };
    const before = report.excluded;
    // A root given by name is followed when it is a link.
    const directory = statSync(root).isDirectory();
    if (!directory && excludes(root)) continue;
    const files = directory ? [...filesIn(root, walk)] : [root];
    if (files.length === 0 && report.excluded === before)
      report.skipped.push({ file: root, reason: "no source file in it" });
    for (const file of files) {
      const source = readSource(file);
      if ("reason" in source) {
        report.skipped.push({ file, reason: source.reason });
        continue;
      }
      report.filesScanned++;
      // Relative to the scanned root: a parent folder called "hubspot" must not make every file count.
      const inside = relative(root, file) || basename(file);
      const { matches, blindSpots, ignored } = scanText(source.text, inside, now);
      report.ignored += ignored;
      if (options.fix) {
        const rewritten = applyRewrites(source.text, matches);
        if (rewritten !== source.text) writeFileSync(file, rewritten);
      }
      const test = TEST_PATH.test(inside);
      for (const { start: _start, stop: _stop, rewrite, ...match } of matches)
        report.findings.push({
          ...match,
          file,
          test,
          fixed: options.fix === true && rewrite !== null,
        });
      for (const spot of blindSpots) report.blindSpots.push({ file, ...spot });
    }
  }
  return report;
}

/** True when nothing is left to fix, to do by hand or to look at. */
export function isClean(report: CheckReport): boolean {
  return (
    report.findings.every((finding) => finding.fixed) &&
    report.blindSpots.length === 0 &&
    report.skipped.length === 0
  );
}

const LABELS = {
  identical: "auto",
  changed: "manual",
  indirect: "manual",
  short_lived: "manual",
  unverified: "manual",
  ending: "manual",
  none: "no replacement",
} as const;

export function formatReport(report: CheckReport, fix: boolean): string {
  const lines: string[] = [];
  for (const finding of report.findings) {
    const action = finding.fixed ? "fixed" : LABELS[finding.verdict];
    const target = finding.replacement ? ` -> ${finding.replacement}` : "";
    const note = finding.note ? ` (${finding.note})` : "";
    lines.push(
      `${finding.file}:${finding.line}  ${finding.path}  ${finding.version} ends ${finding.end.label}  ${action}${target}${note}`,
    );
  }
  for (const spot of report.blindSpots)
    lines.push(`${spot.file}:${spot.line}  not checked: ${spot.text}`);
  for (const { file, reason } of report.skipped) lines.push(`${file}  not checked: ${reason}`);
  if (report.skipped.length > 0)
    lines.push("What is not checked fails the run: fix it, or leave it out with --exclude <path>.");
  const count = (test: (finding: Finding) => boolean) => report.findings.filter(test).length;
  const files = new Set(report.findings.map((finding) => finding.file)).size;
  const fixed = count((finding) => finding.fixed);
  const auto = count((finding) => finding.verdict === "identical" && !finding.fixed);
  const none = count((finding) => finding.verdict === "none");
  const manual = report.findings.length - fixed - auto - none;
  if (report.findings.length === 0)
    lines.push(`kit-hubspot check: no legacy HubSpot path in ${report.filesScanned} files`);
  else {
    lines.push(
      `kit-hubspot check: ${report.findings.length} legacy path(s) in ${files} file(s): ${fix ? `${fixed} fixed` : `${auto} auto (rewritten by --fix)`}, ${manual} manual, ${none} without replacement`,
    );
    lines.push("Unsupported calls may still work, without fixes or stability guarantees.");
  }
  if (report.ignored > 0) lines.push(`${report.ignored} silenced by kit-hubspot-ignore`);
  if (report.excluded > 0) lines.push(`${report.excluded} left out by --exclude`);
  return `${lines.join("\n")}\n`;
}

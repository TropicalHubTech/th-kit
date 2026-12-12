// `kit-hubspot check`: scans directories for HubSpot paths that lose support. Scanning never writes; `fix` rewrites only the
// paths proven to keep the same request and response.
import { lstatSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, extname, join, relative } from "node:path";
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
  /** Files too large to be source code, not read. */
  skipped: string[];
}

export interface CheckOptions {
  fix?: boolean;
  now?: number;
}

function* filesUnder(path: string): Generator<string> {
  const stat = lstatSync(path);
  if (stat.isFile()) yield path;
  if (!stat.isDirectory()) return;
  for (const entry of readdirSync(path, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name),
  )) {
    const child = join(path, entry.name);
    if (entry.isDirectory()) {
      if (!SKIPPED_DIRECTORIES.has(entry.name)) yield* filesUnder(child);
    } else if (
      entry.isFile() &&
      (EXTENSIONS.has(extname(entry.name)) || basename(entry.name) === ".env.example") &&
      !LOCKFILES.has(entry.name)
    )
      yield child;
  }
}

/** Scans files and directories. Throws when one does not exist. */
export function check(paths: readonly string[], options: CheckOptions = {}): CheckReport {
  const now = options.now ?? Date.now();
  const report: CheckReport = { findings: [], blindSpots: [], filesScanned: 0, skipped: [] };
  for (const root of paths)
    for (const file of filesUnder(root)) {
      if (lstatSync(file).size > MAX_BYTES) {
        report.skipped.push(file);
        continue;
      }
      const text = readFileSync(file, "utf8");
      report.filesScanned++;
      // Relative to the scanned root: a parent folder called "hubspot" must not make every file count.
      const inside = relative(root, file) || basename(file);
      const { matches, blindSpots } = scanText(text, inside, now);
      if (options.fix) {
        const rewritten = applyRewrites(text, matches);
        if (rewritten !== text) writeFileSync(file, rewritten);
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
  return report;
}

const LABELS = {
  identical: "auto",
  changed: "manual",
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
  for (const file of report.skipped) lines.push(`${file}  not checked: larger than 2 MB`);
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
  return `${lines.join("\n")}\n`;
}

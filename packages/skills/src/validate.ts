import { existsSync, lstatSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, join, resolve, sep } from "node:path";
import { collectSkillFiles, SkillFilesError } from "./files.ts";
import { parseFrontmatter } from "./frontmatter.ts";

export const MAX_DESCRIPTION = 1024;
export const MAX_SKILL_LINES = 500;
const WARN_SKILL_LINES = 400;
const KEBAB = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export interface SkillReport {
  directory: string;
  name: string | null;
  description: string | null;
  errors: string[];
  warnings: string[];
}

const SECRET_PATTERNS: { label: string; pattern: RegExp }[] = [
  { label: "AWS access key id", pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/ },
  {
    label: "GitHub token",
    pattern: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}\b|\bgithub_pat_[A-Za-z0-9_]{30,}\b/,
  },
  { label: "npm token", pattern: /\bnpm_[A-Za-z0-9]{30,}\b/ },
  { label: "Slack token", pattern: /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/ },
  { label: "Google API key", pattern: /\bAIza[0-9A-Za-z_-]{35}\b/ },
  { label: "OpenAI/Anthropic style API key", pattern: /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{24,}\b/ },
  { label: "private key block", pattern: /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----/ },
  { label: "bearer token", pattern: /\bBearer\s+[A-Za-z0-9._~+/-]{32,}=*/ },
  {
    label: "hard-coded credential assignment",
    pattern:
      /\b(?:api[_-]?key|secret|token|password|passwd)\b["']?\s*[:=]\s*["'][^"'\s$<{][^"'\s]{15,}["']/i,
  },
];

/** Markdown link targets outside code fences and inline code. */
export function relativeLinks(markdown: string): string[] {
  const links: string[] = [];
  let fence: string | null = null;
  for (const rawLine of markdown.split(/\r?\n/)) {
    const fenceMatch = /^\s*(`{3,}|~{3,})/.exec(rawLine);
    if (fenceMatch) {
      const marker = (fenceMatch[1] as string)[0] as string;
      if (fence === null) fence = marker;
      else if (fence === marker) fence = null;
      continue;
    }
    if (fence !== null) continue;
    const line = rawLine.replace(/`[^`]*`/g, "");
    for (const match of line.matchAll(/!?\[[^\]]*\]\(\s*<?([^)\s>]+)>?(?:\s+["'][^)]*["'])?\s*\)/g))
      links.push(match[1] as string);
    const reference = /^\s{0,3}\[[^\]]+\]:\s*<?(\S+?)>?(?:\s|$)/.exec(line);
    if (reference) links.push(reference[1] as string);
  }
  return links.filter((link) => !/^(?:[a-z][a-z0-9+.-]*:|#|\/\/)/i.test(link));
}

function isText(bytes: Buffer): boolean {
  return !bytes.subarray(0, 8000).includes(0);
}

/** Validates one skill folder. Never throws: every problem is an entry of `errors` or `warnings`. */
export function validateSkillDir(directory: string): SkillReport {
  const report: SkillReport = {
    directory,
    name: null,
    description: null,
    errors: [],
    warnings: [],
  };
  const skillFile = join(directory, "SKILL.md");
  if (!existsSync(skillFile) || !statSync(skillFile).isFile()) {
    report.errors.push("SKILL.md is missing");
    return report;
  }
  const source = readFileSync(skillFile, "utf8");
  const lines = source.split(/\r?\n/).length;
  if (lines > MAX_SKILL_LINES)
    report.errors.push(
      `SKILL.md has ${lines} lines (limit ${MAX_SKILL_LINES}); move detail into references/ files`,
    );
  else if (lines > WARN_SKILL_LINES)
    report.warnings.push(`SKILL.md has ${lines} lines; consider moving detail into references/`);

  const front = parseFrontmatter(source);
  if (!front) {
    report.errors.push("SKILL.md must start with a YAML frontmatter block delimited by ---");
    return report;
  }
  report.errors.push(...front.problems);
  const name = front.data.name?.trim();
  const description = front.data.description?.trim();
  const folderName = basename(resolve(directory));
  if (!name) report.errors.push("frontmatter `name` is missing");
  else {
    report.name = name;
    if (!KEBAB.test(name) || name.length > 64)
      report.errors.push(
        `name "${name}" must be kebab-case (a-z, 0-9, hyphens) with at most 64 characters`,
      );
    if (name !== folderName)
      report.errors.push(`name "${name}" must equal the folder name "${folderName}"`);
  }
  if (!description) report.errors.push("frontmatter `description` is missing or empty");
  else {
    report.description = description;
    if (description.length > MAX_DESCRIPTION)
      report.errors.push(
        `description has ${description.length} characters (limit ${MAX_DESCRIPTION})`,
      );
  }
  if (front.body.trim() === "") report.errors.push("the body after the frontmatter is empty");

  let files: ReturnType<typeof collectSkillFiles> = [];
  try {
    files = collectSkillFiles(directory);
  } catch (caught) {
    report.errors.push(caught instanceof SkillFilesError ? caught.message : String(caught));
  }
  const root = resolve(directory);
  const markdownFiles = files.filter((file) => file.relativePath.endsWith(".md"));
  for (const file of markdownFiles) {
    const content = readFileSync(file.absolutePath, "utf8");
    for (const link of relativeLinks(content)) {
      let clean = link.split(/[#?]/)[0] ?? "";
      try {
        clean = decodeURI(clean);
      } catch {
        // A stray "%": looked for as it is written.
      }
      if (clean === "") continue;
      const base = dirname(join(root, file.relativePath));
      const target = resolve(base, clean);
      if (target !== root && !target.startsWith(root + sep))
        report.errors.push(`${file.relativePath}: link "${link}" leaves the skill folder`);
      else if (!existsSync(target))
        report.errors.push(
          `${file.relativePath}: link "${link}" points to a file that does not exist`,
        );
    }
  }
  for (const file of files) {
    const bytes = readFileSync(file.absolutePath);
    if (!isText(bytes)) continue;
    const text = bytes.toString("utf8");
    for (const { label, pattern } of SECRET_PATTERNS)
      if (pattern.test(text))
        report.errors.push(`${file.relativePath}: looks like it contains a secret (${label})`);
  }
  return report;
}

/** Finds the skill folders a path points to: a skill, a `skills/` folder, a package folder, or a folder of skills. */
export function findSkillDirs(path: string): string[] {
  let target = resolve(path);
  if (existsSync(target) && lstatSync(target).isFile() && basename(target) === "SKILL.md")
    target = dirname(target);
  if (!existsSync(target)) return [];
  if (existsSync(join(target, "SKILL.md"))) return [target];
  const container = existsSync(join(target, "skills")) ? join(target, "skills") : target;
  return readdirSync(container)
    .filter((entry) => !entry.startsWith(".") && existsSync(join(container, entry, "SKILL.md")))
    .sort()
    .map((entry) => join(container, entry));
}

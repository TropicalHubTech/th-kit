import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { collectSkillFiles, hashSkillFiles, SkillFilesError } from "./files.ts";
import { validateSkillDir } from "./validate.ts";

export const SCOPE = "@tropicalhub";
const LOCK_FILES = [
  "bun.lock",
  "bun.lockb",
  "package-lock.json",
  "pnpm-lock.yaml",
  "pnpm-workspace.yaml",
  "yarn.lock",
];

export interface SkillSource {
  name: string;
  description: string;
  packageName: string;
  version: string;
  /** Real path of the skill folder inside the package. */
  directory: string;
  hash: string;
}

export interface Discovery {
  projectRoot: string;
  skills: SkillSource[];
  errors: string[];
  packagesScanned: number;
  /** `@tropicalhub/*` packages that a package.json of the project declares and no node_modules has. */
  missingPackages: string[];
}

function readJson(path: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
    return parsed !== null && typeof parsed === "object"
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** The project root: the nearest folder (going up) with a .git, a lockfile or a package.json that declares workspaces; else the nearest package.json folder; else the start folder. */
export function findProjectRoot(start: string): string {
  const origin = resolve(start);
  let nearestManifest: string | null = null;
  for (let dir = origin; ; dir = dirname(dir)) {
    const manifest = existsSync(join(dir, "package.json"))
      ? readJson(join(dir, "package.json"))
      : null;
    if (
      existsSync(join(dir, ".git")) ||
      LOCK_FILES.some((file) => existsSync(join(dir, file))) ||
      manifest?.workspaces
    )
      return dir;
    if (manifest && nearestManifest === null) nearestManifest = dir;
    if (dirname(dir) === dir) break;
  }
  return nearestManifest ?? origin;
}

function workspacePatterns(root: string): string[] {
  const patterns = ["apps/*", "packages/*"];
  const manifest = readJson(join(root, "package.json"));
  const workspaces = manifest?.workspaces;
  const declared = Array.isArray(workspaces)
    ? workspaces
    : Array.isArray((workspaces as { packages?: unknown } | undefined)?.packages)
      ? (workspaces as { packages: unknown[] }).packages
      : [];
  for (const entry of declared) if (typeof entry === "string") patterns.push(entry);
  const pnpmFile = join(root, "pnpm-workspace.yaml");
  if (existsSync(pnpmFile))
    for (const match of readFileSync(pnpmFile, "utf8").matchAll(/^\s*-\s*["']?([^"'#\s]+)["']?/gm))
      patterns.push(match[1] as string);
  return patterns;
}

function expandWorkspace(root: string, pattern: string): string[] {
  const clean = pattern.replace(/^\.\//, "").replace(/\/+$/, "");
  if (clean.startsWith("!") || clean.startsWith("/") || clean.split("/").includes("..")) return [];
  const segments = clean.split("/");
  let current = [root];
  for (const segment of segments) {
    const next: string[] = [];
    for (const dir of current) {
      if (segment === "*" || segment === "**") {
        if (!existsSync(dir)) continue;
        for (const entry of readdirSync(dir).sort())
          if (entry !== "node_modules" && !entry.startsWith("."))
            try {
              if (lstatSync(join(dir, entry)).isDirectory()) next.push(join(dir, entry));
            } catch {
              // vanished while scanning
            }
      } else if (!segment.includes("*")) next.push(join(dir, segment));
    }
    current = next;
  }
  return current;
}

function compareVersions(left: string, right: string): number {
  const parse = (version: string) => {
    const match = /^(\d+)\.(\d+)\.(\d+)(?:-([\w.-]+))?/.exec(version);
    return match
      ? { numbers: [Number(match[1]), Number(match[2]), Number(match[3])], pre: match[4] ?? "" }
      : { numbers: [0, 0, 0], pre: version };
  };
  const a = parse(left);
  const b = parse(right);
  for (let index = 0; index < 3; index++) {
    const difference = (a.numbers[index] as number) - (b.numbers[index] as number);
    if (difference !== 0) return difference;
  }
  if (a.pre === b.pre) return 0;
  if (a.pre === "") return 1;
  if (b.pre === "") return -1;
  return a.pre < b.pre ? -1 : 1;
}

interface PackageCandidate {
  name: string;
  version: string;
  directory: string;
}

/** Finds every `@tropicalhub/*` package visible from `cwd` (hoisted node_modules, workspace members, symlinks) and the skills inside them. */
export function discoverSkills(cwd: string): Discovery {
  const origin = resolve(cwd);
  const projectRoot = findProjectRoot(origin);
  const modulesDirs = new Set<string>();
  const declared = new Set<string>();
  for (let dir = origin; ; dir = dirname(dir)) {
    modulesDirs.add(join(dir, "node_modules"));
    if (dir === projectRoot || dirname(dir) === dir) break;
  }
  for (const pattern of workspacePatterns(projectRoot))
    for (const member of expandWorkspace(projectRoot, pattern))
      modulesDirs.add(join(member, "node_modules"));
  for (const modulesDir of modulesDirs) {
    const manifest = readJson(join(dirname(modulesDir), "package.json"));
    for (const field of ["dependencies", "devDependencies", "optionalDependencies"])
      for (const name of Object.keys(manifest?.[field] ?? {}))
        if (name.startsWith(`${SCOPE}/`)) declared.add(name);
  }

  const candidates: PackageCandidate[] = [];
  const seenDirectories = new Set<string>();
  const errors: string[] = [];
  for (const modulesDir of modulesDirs) {
    const scopeDir = join(modulesDir, SCOPE);
    if (!existsSync(scopeDir)) continue;
    for (const entry of readdirSync(scopeDir).sort()) {
      if (entry.startsWith(".")) continue;
      let real: string;
      try {
        real = realpathSync(join(scopeDir, entry));
      } catch {
        continue; // dangling link
      }
      if (seenDirectories.has(real)) continue;
      seenDirectories.add(real);
      const manifest = readJson(join(real, "package.json"));
      const name = typeof manifest?.name === "string" ? manifest.name : "";
      const version = typeof manifest?.version === "string" ? manifest.version : "";
      if (!name.startsWith(`${SCOPE}/`) || version === "") continue;
      candidates.push({ name, version, directory: real });
    }
  }

  // One version per package: the highest wins (ties keep the nearest one), so two copies of a package never fight over a skill.
  const chosen = new Map<string, PackageCandidate>();
  for (const candidate of candidates) {
    const current = chosen.get(candidate.name);
    if (!current || compareVersions(candidate.version, current.version) > 0)
      chosen.set(candidate.name, candidate);
  }

  const byName = new Map<string, SkillSource>();
  for (const pkg of [...chosen.values()].sort((a, b) => a.name.localeCompare(b.name))) {
    const skillsDir = join(pkg.directory, "skills");
    if (!existsSync(skillsDir)) continue;
    for (const entry of readdirSync(skillsDir).sort()) {
      const directory = join(skillsDir, entry);
      if (entry.startsWith(".") || !existsSync(join(directory, "SKILL.md"))) continue;
      const report = validateSkillDir(directory);
      const label = `${pkg.name}@${pkg.version} skills/${entry}`;
      if (
        !report.name ||
        !report.description ||
        report.name !== entry ||
        !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(report.name)
      ) {
        errors.push(
          `${label} is not a valid skill: ${report.errors[0] ?? "invalid SKILL.md"}. The package author must fix it (th-skills validate).`,
        );
        continue;
      }
      let hash: string;
      try {
        hash = hashSkillFiles(collectSkillFiles(directory));
      } catch (caught) {
        errors.push(
          `${label} cannot be read: ${caught instanceof SkillFilesError ? caught.message : String(caught)}`,
        );
        continue;
      }
      const source: SkillSource = {
        name: report.name,
        description: report.description,
        packageName: pkg.name,
        version: pkg.version,
        directory: realpathSync(directory),
        hash,
      };
      const existing = byName.get(source.name);
      if (existing)
        errors.push(
          `skill name conflict: "${source.name}" is provided by both ${existing.packageName}@${existing.version} and ${source.packageName}@${source.version}. Skill names must be unique; one package has to rename it.`,
        );
      else byName.set(source.name, source);
    }
  }
  const skills = [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
  const missingPackages = [...declared].filter((name) => !chosen.has(name)).sort();
  return { projectRoot, skills, errors, packagesScanned: chosen.size, missingPackages };
}

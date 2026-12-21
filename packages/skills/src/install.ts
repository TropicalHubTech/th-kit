import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
  copyFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join, sep } from "node:path";
import { instructionFilesStale, syncInstructionFiles } from "./agents-md.ts";
import type { InstructionFileResult } from "./agents-md.ts";
import { discoverSkills } from "./discover.ts";
import type { Discovery, SkillSource } from "./discover.ts";
import { collectSkillFiles, hashSkillFiles, MARKER_FILE } from "./files.ts";

export type Target = "claude" | "agents" | "both";

export interface SkillOptions {
  /** Where discovery starts; the project root is found from here. */
  cwd: string;
  target: Target;
  /** Install into the home folder (~/.claude/skills, ~/.agents/skills) instead of the project. */
  global: boolean;
  /** Home folder used by `global` (defaults to the real one; tests pass a temporary folder). */
  homeDir?: string;
  force: boolean;
  dryRun: boolean;
  /** Update the AGENTS.md / CLAUDE.md block (project installs only). */
  updateInstructionFiles: boolean;
}

export const defaultOptions = (cwd: string): SkillOptions => ({
  cwd,
  target: "both",
  global: false,
  force: false,
  dryRun: false,
  updateInstructionFiles: true,
});

interface Marker {
  managedBy: "th-skills";
  package: string;
  version: string;
  skill: string;
  hash: string;
}

export type ActionKind = "installed" | "updated" | "unchanged" | "kept" | "pruned" | "refused";

export interface Action {
  kind: ActionKind;
  skill: string;
  /** Skills folder the action applies to, relative to the base (project root or home). */
  folder: string;
  detail?: string;
}

export interface InstallResult {
  discovery: Discovery;
  base: string;
  folders: string[];
  actions: Action[];
  instructionFiles: InstructionFileResult[];
  errors: string[];
  ok: boolean;
}

const FOLDERS: Record<Exclude<Target, "both">, string> = {
  claude: ".claude/skills",
  agents: ".agents/skills",
};

export function targetFolders(target: Target): string[] {
  return target === "both" ? [FOLDERS.claude, FOLDERS.agents] : [FOLDERS[target]];
}

function readMarker(directory: string): Marker | null {
  try {
    if (!lstatSync(directory).isDirectory()) return null;
    const parsed = JSON.parse(
      readFileSync(join(directory, MARKER_FILE), "utf8"),
    ) as Partial<Marker>;
    if (parsed.managedBy !== "th-skills" || typeof parsed.skill !== "string") return null;
    return parsed as Marker;
  } catch {
    return null;
  }
}

function markerFor(source: SkillSource): Marker {
  return {
    managedBy: "th-skills",
    package: source.packageName,
    version: source.version,
    skill: source.name,
    hash: source.hash,
  };
}

function exists(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
}

/** Refuses a target folder that, through symlinks, would leave the base folder. */
function assertInside(base: string, path: string): void {
  const realBase = realpathSync(base);
  let probe = path;
  while (!exists(probe)) probe = dirname(probe);
  const realProbe = realpathSync(probe);
  if (realProbe !== realBase && !realProbe.startsWith(realBase + sep))
    throw new Error(`${path} resolves outside ${realBase}; refusing to write there`);
}

type SkillState = "current" | "missing" | "outdated" | "foreign";

function stateOf(destination: string, source: SkillSource): SkillState {
  if (!exists(destination)) return "missing";
  const marker = readMarker(destination);
  if (!marker || marker.skill !== source.name) return "foreign";
  const expected = markerFor(source);
  if (
    marker.package !== expected.package ||
    marker.version !== expected.version ||
    marker.hash !== expected.hash
  )
    return "outdated";
  try {
    return hashSkillFiles(collectSkillFiles(destination)) === source.hash ? "current" : "outdated";
  } catch {
    return "outdated";
  }
}

interface Orphan {
  skill: string;
  packageName: string;
  /** Its package is still declared, only not installed: the skill is not an orphan until somebody removes the dependency. */
  isMissing: boolean;
}

function orphansIn(folder: string, discovery: Discovery): Orphan[] {
  if (!exists(folder)) return [];
  const wanted = new Set(discovery.skills.map((skill) => skill.name));
  const missing = new Set(discovery.missingPackages);
  return readdirSync(folder)
    .filter((entry) => !entry.startsWith(".") && !wanted.has(entry))
    .sort()
    .flatMap((entry) => {
      const marker = readMarker(join(folder, entry));
      return marker?.skill === entry
        ? [
            {
              skill: entry,
              packageName: marker.package,
              isMissing: missing.has(marker.package),
            },
          ]
        : [];
    });
}

const notInstalled = ({ packageName }: Orphan): string =>
  `${packageName} is declared in package.json but not installed; to refresh it, run your package manager's install, then th-skills install`;

function writeSkill(folder: string, source: SkillSource): void {
  const tag = `${process.pid}-${Date.now()}`;
  const temporary = join(folder, `.th-skills-tmp-${source.name}-${tag}`);
  const backup = join(folder, `.th-skills-old-${source.name}-${tag}`);
  const destination = join(folder, source.name);
  rmSync(temporary, { recursive: true, force: true });
  try {
    for (const file of collectSkillFiles(source.directory)) {
      const out = join(temporary, ...file.relativePath.split("/"));
      mkdirSync(dirname(out), { recursive: true });
      copyFileSync(file.absolutePath, out);
    }
    writeFileSync(join(temporary, MARKER_FILE), `${JSON.stringify(markerFor(source), null, 2)}\n`);
    if (exists(destination)) {
      renameSync(destination, backup);
      try {
        renameSync(temporary, destination);
      } catch (caught) {
        renameSync(backup, destination);
        throw caught;
      }
      rmSync(backup, { recursive: true, force: true });
    } else renameSync(temporary, destination);
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
}

function resolveBase(options: SkillOptions, discovery: Discovery): string {
  return options.global ? (options.homeDir ?? homedir()) : discovery.projectRoot;
}

/** Copies the discovered skills into the target folders, refuses to touch folders it did not create, and prunes its own orphans. */
export function installSkills(options: SkillOptions): InstallResult {
  const discovery = discoverSkills(options.cwd);
  const base = resolveBase(options, discovery);
  const folders = targetFolders(options.target);
  const result: InstallResult = {
    discovery,
    base,
    folders,
    actions: [],
    instructionFiles: [],
    errors: [...discovery.errors],
    ok: true,
  };
  if (result.errors.length > 0) {
    result.ok = false;
    return result;
  }
  for (const relativeFolder of folders) {
    const folder = join(base, ...relativeFolder.split("/"));
    try {
      if (!existsSync(base)) throw new Error(`${base} does not exist`);
      assertInside(base, folder);
    } catch (caught) {
      result.errors.push(caught instanceof Error ? caught.message : String(caught));
      continue;
    }
    if (!options.dryRun && discovery.skills.length > 0) mkdirSync(folder, { recursive: true });
    for (const source of discovery.skills) {
      const destination = join(folder, source.name);
      const state = stateOf(destination, source);
      const action = (kind: ActionKind, detail?: string): void => {
        result.actions.push({
          kind,
          skill: source.name,
          folder: relativeFolder,
          ...(detail ? { detail } : {}),
        });
      };
      if (state === "current") action("unchanged");
      else if (state === "foreign" && !options.force) {
        action(
          "refused",
          `${join(relativeFolder, source.name)} already exists and was not created by th-skills; move it away or rerun with --force`,
        );
        result.ok = false;
      } else {
        if (!options.dryRun) {
          try {
            writeSkill(folder, source);
          } catch (caught) {
            result.errors.push(
              `${source.name}: ${caught instanceof Error ? caught.message : String(caught)}`,
            );
            continue;
          }
        }
        action(
          state === "missing" ? "installed" : "updated",
          state === "foreign"
            ? "replaced a folder without a th-skills marker (--force)"
            : undefined,
        );
      }
    }
    if (!options.global)
      for (const orphan of orphansIn(folder, discovery)) {
        if (orphan.isMissing) {
          // Not a failure: a production install leaves the devDependencies out on purpose.
          result.actions.push({
            kind: "kept",
            skill: orphan.skill,
            folder: relativeFolder,
            detail: notInstalled(orphan),
          });
          continue;
        }
        if (!options.dryRun) rmSync(join(folder, orphan.skill), { recursive: true, force: true });
        result.actions.push({
          kind: "pruned",
          skill: orphan.skill,
          folder: relativeFolder,
          detail: "its package is no longer installed",
        });
      }
  }
  // With a package missing the list is incomplete: the block stays as it was.
  const isComplete = !result.actions.some((action) => action.kind === "kept");
  if (
    !options.global &&
    options.updateInstructionFiles &&
    result.errors.length === 0 &&
    isComplete
  )
    result.instructionFiles = syncInstructionFiles(base, discovery.skills, folders, options.dryRun);
  result.ok = result.ok && result.errors.length === 0;
  return result;
}

export interface Problem {
  folder: string;
  skill: string;
  problem: "missing" | "outdated" | "orphan" | "blocked" | "instructions";
  detail: string;
}

export interface CheckResult {
  discovery: Discovery;
  problems: Problem[];
  errors: string[];
  ok: boolean;
}

/** Compares what is installed with what node_modules provides, without writing anything. */
export function checkSkills(options: SkillOptions): CheckResult {
  const discovery = discoverSkills(options.cwd);
  const base = resolveBase(options, discovery);
  const folders = targetFolders(options.target);
  const problems: Problem[] = [];
  for (const relativeFolder of folders) {
    const folder = join(base, ...relativeFolder.split("/"));
    for (const source of discovery.skills) {
      const state = stateOf(join(folder, source.name), source);
      if (state === "missing")
        problems.push({
          folder: relativeFolder,
          skill: source.name,
          problem: "missing",
          detail: "not installed",
        });
      else if (state === "outdated")
        problems.push({
          folder: relativeFolder,
          skill: source.name,
          problem: "outdated",
          detail: `differs from ${source.packageName}@${source.version}`,
        });
      else if (state === "foreign")
        problems.push({
          folder: relativeFolder,
          skill: source.name,
          problem: "blocked",
          detail: "a folder without a th-skills marker is in the way",
        });
    }
    if (!options.global)
      for (const orphan of orphansIn(folder, discovery))
        problems.push({
          folder: relativeFolder,
          skill: orphan.skill,
          problem: "orphan",
          detail: orphan.isMissing
            ? `${orphan.packageName} is declared but not installed; run your package manager's install first`
            : "its package is no longer installed",
        });
  }
  if (!options.global && options.updateInstructionFiles && discovery.errors.length === 0)
    for (const stale of instructionFilesStale(base, discovery.skills, folders))
      problems.push({
        folder: ".",
        skill: stale.file,
        problem: "instructions",
        detail:
          stale.change === "malformed"
            ? "th-skills markers are unbalanced"
            : "the th-skills block is out of date",
      });
  return {
    discovery,
    problems,
    errors: discovery.errors,
    ok: problems.length === 0 && discovery.errors.length === 0,
  };
}

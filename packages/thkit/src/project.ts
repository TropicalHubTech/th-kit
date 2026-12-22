import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { KITS, SCOPE } from "./catalog.ts";

export type PackageManager = "bun" | "pnpm" | "yarn" | "npm";

export interface Project {
  /** The folder that holds the package.json the kits are added to. */
  dir: string;
  name: string;
  packageManager: PackageManager;
  /** The root of a monorepo: kits usually belong in one of its apps. */
  isWorkspaceRoot: boolean;
  /** Kits the package.json already declares, with the range it asks for. */
  installed: ReadonlyMap<string, string>;
}

interface Manifest {
  name?: string;
  packageManager?: string;
  workspaces?: unknown;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}

const LOCKFILES: readonly [string, PackageManager][] = [
  ["bun.lock", "bun"],
  ["bun.lockb", "bun"],
  ["pnpm-lock.yaml", "pnpm"],
  ["yarn.lock", "yarn"],
  ["package-lock.json", "npm"],
];

const MANAGERS: readonly PackageManager[] = ["bun", "pnpm", "yarn", "npm"];

/** The folder and every folder above it, nearest first. */
export function foldersUp(from: string): string[] {
  const folders = [from];
  for (let dir = from; dirname(dir) !== dir; dir = dirname(dir)) folders.push(dirname(dir));
  return folders;
}

function readManifest(dir: string): Manifest | null {
  const path = join(dir, "package.json");
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, "utf8")) as Manifest;
  } catch {
    throw new Error(`${path} is not valid JSON. Fix it and run thkit again.`);
  }
}

function detectPackageManager(dir: string, userAgent: string): PackageManager {
  for (const folder of foldersUp(dir)) {
    const declared = readManifest(folder)?.packageManager?.split("@")[0];
    const manager = MANAGERS.find((name) => name === declared);
    if (manager) return manager;
    const lockfile = LOCKFILES.find(([file]) => existsSync(join(folder, file)));
    if (lockfile) return lockfile[1];
  }
  // A new project says nothing yet: follow whoever started this command.
  return MANAGERS.find((name) => userAgent.startsWith(`${name}/`)) ?? "bun";
}

/** The project the kits go to: the nearest package.json, from `cwd` up. Null when there is none. */
export function findProject(
  cwd: string,
  userAgent = process.env.npm_config_user_agent ?? "",
): Project | null {
  for (const dir of foldersUp(cwd)) {
    const manifest = readManifest(dir);
    if (!manifest) continue;
    const declared = { ...manifest.devDependencies, ...manifest.dependencies };
    const installed = new Map<string, string>();
    for (const { slug } of KITS) {
      const range = declared[`${SCOPE}/${slug}`];
      if (range !== undefined) installed.set(slug, range);
    }
    return {
      dir,
      name: manifest.name ?? dir.split(/[\\/]/).pop() ?? dir,
      packageManager: detectPackageManager(dir, userAgent),
      isWorkspaceRoot:
        manifest.workspaces !== undefined || existsSync(join(dir, "pnpm-workspace.yaml")),
      installed,
    };
  }
  return null;
}

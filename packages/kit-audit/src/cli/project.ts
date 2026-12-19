/** Where `guide` and `init` read and write, with the defaults of a real run. */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { nodeCliFileSystem, type CliFileSystem } from "./files.ts";
import type { CliDeps } from "./shared.ts";

export type ProjectContext = {
  fs: CliFileSystem;
  cwd: string;
  /** Folder of the installed `@tropicalhub/kit-audit`: `skills/` lives there. */
  packageRoot: string;
};

export function projectContext(deps: CliDeps): ProjectContext {
  return {
    fs: deps.fs ?? nodeCliFileSystem,
    cwd: deps.cwd ?? process.cwd(),
    packageRoot: deps.packageRoot ?? fileURLToPath(new URL("../../", import.meta.url)),
  };
}

/** Every folder from `start` up to the root, closest first. */
export function ancestors(start: string): string[] {
  const folders = [start];
  for (let current = start; dirname(current) !== current;) {
    current = dirname(current);
    folders.push(current);
  }
  return folders;
}

export const joinPath = join;

/** The skill of the package; its references are the guides of `th-audit guide`. */
export const SKILL_NAME = "tropicalhub-kit-audit";

export const PACKAGE_NAME = "@tropicalhub/kit-audit";

import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

/** A source the site needs is missing or inconsistent. The message says what to fix. */
export class SiteDataError extends Error {
  override name = "SiteDataError";
}

export function readText(root: string, file: string, fix: string): string {
  const path = join(root, file);
  if (!existsSync(path)) throw new SiteDataError(`${file} is missing: ${fix}`);
  return readFileSync(path, "utf8");
}

export function readJson<Value>(root: string, file: string, fix: string): Value {
  return JSON.parse(readText(root, file, fix)) as Value;
}

/** Walks up to the folder whose package.json declares workspaces. `import.meta.url` moves when the site is bundled. */
export function findRepositoryRoot(start: string = process.cwd()): string {
  const manifest = join(start, "package.json");
  if (existsSync(manifest) && "workspaces" in JSON.parse(readFileSync(manifest, "utf8")))
    return start;
  const parent = dirname(start);
  if (parent === start)
    throw new SiteDataError("repository root not found: run the site from inside the repository");
  return findRepositoryRoot(parent);
}

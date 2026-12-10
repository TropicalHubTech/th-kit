import { createHash } from "node:crypto";
import { lstatSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { join, relative, sep } from "node:path";

export const MARKER_FILE = ".th-skills.json";
const SKIPPED = new Set([".git", "node_modules", ".DS_Store", MARKER_FILE]);
const MAX_FILES = 2000;
const MAX_BYTES = 20 * 1024 * 1024;

export interface SkillFile {
  /** Path relative to the skill folder, with forward slashes. */
  relativePath: string;
  /** Real path of the file to read (symlinks already resolved and checked to stay inside the skill). */
  absolutePath: string;
}

export class SkillFilesError extends Error {}

/**
 * Lists the regular files of a skill folder in a stable order. Symlinks are followed only when they resolve inside the
 * skill folder; one that points elsewhere is refused, so copying a skill can never pull in files from outside it.
 */
export function collectSkillFiles(skillDir: string): SkillFile[] {
  const root = realpathSync(skillDir);
  const files: SkillFile[] = [];
  let bytes = 0;
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir).sort()) {
      if (SKIPPED.has(entry)) continue;
      const path = join(dir, entry);
      const stat = lstatSync(path);
      let real = path;
      if (stat.isSymbolicLink()) {
        try {
          real = realpathSync(path);
        } catch {
          throw new SkillFilesError(`${relative(root, path)} is a broken symlink`);
        }
        if (real !== root && !real.startsWith(root + sep))
          throw new SkillFilesError(
            `${relative(root, path)} is a symlink that points outside the skill`,
          );
      }
      const target = lstatSync(real);
      if (target.isDirectory()) walk(real);
      else if (target.isFile()) {
        bytes += target.size;
        files.push({
          relativePath: relative(root, path).split(sep).join("/"),
          absolutePath: real,
        });
        if (files.length > MAX_FILES || bytes > MAX_BYTES)
          throw new SkillFilesError("the skill is too large (more than 2000 files or 20 MB)");
      }
    }
  };
  walk(root);
  return files;
}

/** Content hash of a skill folder: same files and bytes, same hash, whatever the machine or the install layout. */
export function hashSkillFiles(files: SkillFile[]): string {
  const hash = createHash("sha256");
  for (const file of files) {
    const bytes = readFileSync(file.absolutePath);
    hash.update(`${file.relativePath}\0${bytes.length}\0`);
    hash.update(bytes);
  }
  return hash.digest("hex");
}

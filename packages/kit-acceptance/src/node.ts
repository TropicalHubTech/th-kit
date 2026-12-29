// Reading package files from a directory, for server code and CI. The file name is the package slug; files starting
// with `_` or `.` are templates and are left out.

import fs from "node:fs";
import path from "node:path";

import {
  parseAcceptancePackage,
  ACCEPTANCE_SLUG_PATTERN,
  AcceptancePackageError,
  type AcceptancePackage,
} from "./package.ts";

/** Parses JSON text into a package; a JSON syntax error names no file, the caller adds the context. */
export function parseAcceptancePackageJson(text: string): AcceptancePackage {
  return parseAcceptancePackage(JSON.parse(text) as unknown);
}

function readPackageFile(filePath: string, expectedSlug: string): AcceptancePackage {
  let pkg: AcceptancePackage;
  try {
    pkg = parseAcceptancePackageJson(fs.readFileSync(filePath, "utf8"));
  } catch (error) {
    if (error instanceof AcceptancePackageError) {
      throw new AcceptancePackageError(error.issues.map((issue) => `${filePath}: ${issue}`));
    }
    throw error;
  }
  if (pkg.slug !== expectedSlug) {
    throw new AcceptancePackageError([
      `${filePath}: slug "${pkg.slug}" differs from the file name "${expectedSlug}"`,
    ]);
  }
  return pkg;
}

/**
 * Reads `<directory>/<slug>.json`. Returns null when the slug is not valid or the file does not exist; throws
 * `AcceptancePackageError` when the file is malformed or names another slug.
 */
export function readAcceptancePackageFile(
  slug: string,
  directory: string,
): AcceptancePackage | null {
  if (!ACCEPTANCE_SLUG_PATTERN.test(slug)) return null;
  const filePath = path.join(directory, `${slug}.json`);
  if (!fs.existsSync(filePath)) return null;
  return readPackageFile(filePath, slug);
}

/**
 * Reads every active package in the directory, sorted by slug. Invalid files throw with the file path in `issues`,
 * so a broken package fails a build or a test instead of disappearing from the page.
 */
export function listAcceptancePackageFiles(directory: string): AcceptancePackage[] {
  if (!fs.existsSync(directory)) return [];
  const files = fs
    .readdirSync(directory, { withFileTypes: true })
    .filter(
      (entry) =>
        entry.isFile() &&
        entry.name.endsWith(".json") &&
        !entry.name.startsWith("_") &&
        !entry.name.startsWith("."),
    )
    .map((entry) => entry.name)
    .sort();
  const packages: AcceptancePackage[] = [];
  for (const fileName of files) {
    const slug = fileName.slice(0, -".json".length);
    if (!ACCEPTANCE_SLUG_PATTERN.test(slug)) {
      throw new AcceptancePackageError([
        `${fileName}: the file name is a package slug (lowercase letters, digits and hyphens)`,
      ]);
    }
    const pkg = readPackageFile(path.join(directory, fileName), slug);
    if (!pkg.archived) packages.push(pkg);
  }
  return packages;
}

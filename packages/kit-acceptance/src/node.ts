// Reading package files from a directory, for server code and CI. The file name is the package ticket; files starting
// with `_` or `.` are templates and are left out.

import fs from "node:fs";
import path from "node:path";

import {
  parseAcceptancePackage,
  ACCEPTANCE_TICKET_PATTERN,
  AcceptancePackageError,
  type AcceptancePackage,
} from "./package.ts";

/** Parses JSON text into a package; a JSON syntax error names no file, the caller adds the context. */
export function parseAcceptancePackageJson(text: string): AcceptancePackage {
  return parseAcceptancePackage(JSON.parse(text) as unknown);
}

function readPackageFile(filePath: string, expectedTicket: string): AcceptancePackage {
  let pkg: AcceptancePackage;
  try {
    pkg = parseAcceptancePackageJson(fs.readFileSync(filePath, "utf8"));
  } catch (error) {
    if (error instanceof AcceptancePackageError) {
      throw new AcceptancePackageError(error.issues.map((issue) => `${filePath}: ${issue}`));
    }
    throw error;
  }
  if (pkg.ticket !== expectedTicket) {
    throw new AcceptancePackageError([
      `${filePath}: ticket "${pkg.ticket}" differs from the file name "${expectedTicket}"`,
    ]);
  }
  return pkg;
}

/**
 * Reads `<directory>/<ticket>.json`. Returns null when the ticket is not a valid slug or the file does not exist; throws
 * `AcceptancePackageError` when the file is malformed or names another ticket.
 */
export function readAcceptancePackageFile(
  ticket: string,
  directory: string,
): AcceptancePackage | null {
  if (!ACCEPTANCE_TICKET_PATTERN.test(ticket)) return null;
  const filePath = path.join(directory, `${ticket}.json`);
  if (!fs.existsSync(filePath)) return null;
  return readPackageFile(filePath, ticket);
}

/**
 * Reads every active package in the directory, sorted by ticket. Invalid files throw with the file path in `issues`,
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
    const ticket = fileName.slice(0, -".json".length);
    if (!ACCEPTANCE_TICKET_PATTERN.test(ticket)) {
      throw new AcceptancePackageError([
        `${fileName}: the file name is a package ticket (lowercase letters, digits and hyphens)`,
      ]);
    }
    const pkg = readPackageFile(path.join(directory, fileName), ticket);
    if (!pkg.archived) packages.push(pkg);
  }
  return packages;
}

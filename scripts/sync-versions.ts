// After `changeset version`, keep the `workspace:*` ranges and the generated agent docs in step with the new versions.
// Workspace ranges are resolved to real versions by `bun pm pack`, so there is nothing to rewrite in package.json;
// this script fails loudly if a package still points at a version that does not exist in the workspace, and writes the version of
// kit-audit in its source, where the browser bundle carries it.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const packagesDir = new URL("../packages", import.meta.url).pathname;
const manifests = readdirSync(packagesDir).map(
  (dir) =>
    JSON.parse(readFileSync(join(packagesDir, dir, "package.json"), "utf8")) as {
      name: string;
      version: string;
      dependencies?: Record<string, string>;
    },
);
const versions = new Map(manifests.map((manifest) => [manifest.name, manifest.version]));

const problems: string[] = [];
for (const manifest of manifests) {
  for (const [name, range] of Object.entries(manifest.dependencies ?? {})) {
    if (
      versions.has(name) &&
      !range.startsWith("workspace:") &&
      range.replace(/^[\^~]/, "") !== versions.get(name)
    ) {
      problems.push(
        `${manifest.name} depends on ${name}@${range} but the workspace has ${versions.get(name)}`,
      );
    }
  }
}
if (problems.length > 0) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log(`sync-versions: ${manifests.length} packages consistent`);

const auditRelease = versions.get("@tropicalhub/kit-audit");
if (!auditRelease) throw new Error("kit-audit is not in the workspace");
const auditVersion = join(packagesDir, "kit-audit/src/core/version.ts");
writeFileSync(
  auditVersion,
  readFileSync(auditVersion, "utf8").replace(
    /(AUDIT_VERSION = ")[^"]*/,
    (_match, start: string) => start + auditRelease,
  ),
);

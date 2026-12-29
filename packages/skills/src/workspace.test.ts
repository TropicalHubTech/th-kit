import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { discoverSkills } from "./discover.ts";

const repositoryRoot = join(import.meta.dir, "..", "..", "..");
const packagesDir = join(repositoryRoot, "packages");

// Every kit ships a skill that `th-skills install` can find. The two installers are not kits: this one, and `thkit`, which is
// outside the scope that `th-skills` looks into.
const kitPackages = readdirSync(packagesDir).filter((name) => {
  const manifest = join(packagesDir, name, "package.json");
  if (name === "skills" || !existsSync(manifest)) return false;
  return (JSON.parse(readFileSync(manifest, "utf8")) as { name: string }).name.startsWith(
    "@tropicalhub/",
  );
});

describe("the skills of this repository", () => {
  const discovery = discoverSkills(repositoryRoot);

  test("discovery reads every package of the workspace without errors", () => {
    expect(discovery.errors).toEqual([]);
  });

  test("a kit with a server surface also ships a headless client, React hooks and a testing entry", () => {
    for (const name of kitPackages) {
      const manifest = JSON.parse(
        readFileSync(join(packagesDir, name, "package.json"), "utf8"),
      ) as { exports: Record<string, unknown> };
      if (!("./server" in manifest.exports)) continue;
      const hasClient = "./client" in manifest.exports || "./browser" in manifest.exports;
      expect([name, hasClient]).toEqual([name, true]);
      expect([name, "./react" in manifest.exports]).toEqual([name, true]);
      expect([name, "./testing" in manifest.exports]).toEqual([name, true]);
    }
  });

  for (const name of kitPackages) {
    test(`${name} publishes a skill, lists it in files, and th-skills discovers it`, () => {
      const manifest = JSON.parse(
        readFileSync(join(packagesDir, name, "package.json"), "utf8"),
      ) as {
        name: string;
        files: string[];
      };
      expect(manifest.files).toContain("skills");
      const skill = discovery.skills.find((source) => source.packageName === manifest.name);
      expect(skill?.name).toBe(`tropicalhub-${name}`);
    });
  }
});

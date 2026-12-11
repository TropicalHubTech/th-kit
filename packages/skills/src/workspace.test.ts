import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { discoverSkills } from "./discover.ts";

const repositoryRoot = join(import.meta.dir, "..", "..", "..");
const packagesDir = join(repositoryRoot, "packages");

// Every published kit package except the installer itself ships a skill that `th-skills install` can find.
const kitPackages = readdirSync(packagesDir).filter(
  (name) => name !== "skills" && existsSync(join(packagesDir, name, "package.json")),
);

describe("the skills of this repository", () => {
  const discovery = discoverSkills(repositoryRoot);

  test("discovery reads every package of the workspace without errors", () => {
    expect(discovery.errors).toEqual([]);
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

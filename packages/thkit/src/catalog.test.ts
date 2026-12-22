import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { KITS, SCOPE, findKit, kitFromInput, searchKits } from "./catalog.ts";

const packagesDir = join(import.meta.dir, "../..");
const manifestOf = (dir: string) =>
  JSON.parse(readFileSync(join(packagesDir, dir, "package.json"), "utf8")) as {
    exports: Record<string, unknown>;
  };

test("the table offers every kit of the workspace, and only those", () => {
  const published = readdirSync(packagesDir).filter((dir) => dir.startsWith("kit-"));
  expect(KITS.map((kit) => kit.slug).sort()).toEqual(published.sort());
});

test("a kit says it needs Postgres exactly when it ships a Postgres store", () => {
  for (const kit of KITS)
    expect([kit.slug, kit.needs.includes("Postgres")]).toEqual([
      kit.slug,
      "./postgres" in manifestOf(kit.slug).exports,
    ]);
});

test("the kits used together match the install line of each README", () => {
  for (const kit of KITS) {
    const readme = readFileSync(join(packagesDir, kit.slug, "README.md"), "utf8");
    const line = readme.match(/bun add (@tropicalhub\/kit-[^`#\n]*)/)?.[1];
    if (!line) continue;
    const documented = line.trim().split(/\s+/).sort();
    const offered = [kit.slug, ...kit.usedWith].map((slug) => `${SCOPE}/${slug}`).sort();
    expect(offered).toEqual(documented);
  }
});

test("a kit is found by its short name, its name or its package", () => {
  for (const input of ["queue", "kit-queue", "@tropicalhub/kit-queue", " Queue "])
    expect(kitFromInput(input)).toBe(findKit("kit-queue"));
  expect(kitFromInput("constructor")).toBeUndefined();
});

test("a detail of another kit never hides the one the search is about", () => {
  // kit-mail also mentions login codes, but only among its details.
  expect(searchKits("login").map((kit) => kit.slug)).toEqual(["kit-auth"]);
  expect(searchKits("saml").map((kit) => kit.slug)).toEqual(["kit-auth"]);
});

test("a search needs every word, wherever each one is", () => {
  expect(searchKits("login postgres").map((kit) => kit.slug)).toEqual(["kit-auth"]);
  expect(searchKits("login nothing-like-this")).toEqual([]);
  expect(searchKits("  ")).toHaveLength(KITS.length);
});

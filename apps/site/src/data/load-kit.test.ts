import { afterEach, describe, expect, test } from "bun:test";
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { content } from "../content/index.ts";
import { loadKit } from "./load-kit.ts";
import { findRepositoryRoot } from "./source.ts";

const repository = findRepositoryRoot(import.meta.dir);
const copies: string[] = [];

afterEach(() => {
  for (const copy of copies.splice(0)) rmSync(copy, { recursive: true, force: true });
});

/** A throwaway copy of the sources the site reads, so a test can break them. */
function copyRepository(): string {
  const copy = mkdtempSync(join(tmpdir(), "th-kit-site-"));
  copies.push(copy);
  const skipped = new Set(["node_modules", "dist", ".git", ".astro", "apps"]);
  for (const entry of readdirSync(repository))
    if (!skipped.has(entry))
      cpSync(join(repository, entry), join(copy, entry), {
        recursive: true,
        filter: (path) => !skipped.has(basename(path)),
      });
  return copy;
}

const readJson = (root: string, file: string) => JSON.parse(readFileSync(join(root, file), "utf8"));
const writeJson = (root: string, file: string, value: unknown) =>
  writeFileSync(join(root, file), JSON.stringify(value));

function addPackage(root: string): void {
  cpSync(join(root, "packages/kit-tools"), join(root, "packages/kit-extra"), { recursive: true });
  const manifest = readJson(root, "packages/kit-extra/package.json");
  writeJson(root, "packages/kit-extra/package.json", {
    ...manifest,
    name: "@tropicalhub/kit-extra",
  });
}

function addSize(root: string): void {
  const file = readJson(root, "docs/size-latest.json");
  file.sizes["kit-extra"] = { gzipBytes: 1, budgetBytes: 2 };
  writeJson(root, "docs/size-latest.json", file);
}

const contentWithExtra = (locales: ("pt-BR" | "en")[]) => {
  const copy = structuredClone(content);
  for (const locale of locales)
    copy[locale].packages = {
      ...copy[locale].packages,
      "kit-extra": copy[locale].packages["kit-tools"]!,
    };
  return copy;
};

describe("site data", () => {
  test("lists every publishable package with the version of its package.json", () => {
    const expected = readdirSync(join(repository, "packages"))
      .map((folder) => readJson(repository, `packages/${folder}/package.json`))
      .filter((manifest) => !manifest.private)
      .map((manifest) => `${manifest.name}@${manifest.version}`);

    const listed = loadKit({ root: repository }).packages.map(
      (pkg) => `${pkg.name}@${pkg.version}`,
    );

    expect(listed.toSorted()).toEqual(expected.toSorted());
  });

  test("takes sizes and measurements from the JSON files, not from the README text", () => {
    const root = copyRepository();
    const size = readJson(root, "docs/size-latest.json");
    size.sizes["kit-queue"].gzipBytes = 4321;
    writeJson(root, "docs/size-latest.json", size);
    const bench = readJson(root, "docs/bench-latest.json");
    bench.tools.runToolOverheadMicros = 98.76;
    writeJson(root, "docs/bench-latest.json", bench);

    const { packages } = loadKit({ root });
    const queue = packages.find((pkg) => pkg.slug === "kit-queue")!;
    const overhead = packages
      .find((pkg) => pkg.slug === "kit-tools")!
      .performance!.rows.flatMap((row) => row.measurements)
      .find((measurement) => measurement.path === "tools.runToolOverheadMicros");

    expect(queue.sizes.find((entry) => entry.key === "kit-queue")?.gzipBytes).toBe(4321);
    expect(overhead?.value).toBe(98.76);
  });

  test("a new package appears on its own once it has a size and content in both languages", () => {
    const root = copyRepository();
    addPackage(root);

    expect(() => loadKit({ root, content: contentWithExtra(["pt-BR", "en"]) })).toThrow(
      "scripts/measure-size.ts",
    );

    addSize(root);
    expect(() => loadKit({ root })).toThrow('no pt-BR content for "kit-extra"');
    expect(() => loadKit({ root, content: contentWithExtra(["pt-BR"]) })).toThrow(
      'add the "kit-extra" entry to apps/site/src/content/en/packages.ts',
    );

    const { packages } = loadKit({ root, content: contentWithExtra(["pt-BR", "en"]) });
    expect(packages.map((pkg) => pkg.name)).toContain("@tropicalhub/kit-extra");
  });

  test("fails when a changelog is behind the package version", () => {
    const root = copyRepository();
    const manifest = readJson(root, "packages/kit-tools/package.json");
    writeJson(root, "packages/kit-tools/package.json", { ...manifest, version: "9.9.9" });

    expect(() => loadKit({ root })).toThrow('must start with "## 9.9.9"');
  });
});

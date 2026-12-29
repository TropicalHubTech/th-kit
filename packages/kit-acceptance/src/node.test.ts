import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, test } from "bun:test";

import { listAcceptancePackageFiles, readAcceptancePackageFile } from "./node.ts";
import { AcceptancePackageError } from "./package.ts";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acceptance-packages-"));
  tempDirs.push(dir);
  return dir;
}

function packageJson(slug: string, overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    slug,
    title: `Delivery ${slug}`,
    summary: "What changed.",
    origin: { kind: "email", reference: "thread-1" },
    approvalTarget: { recordId: "123" },
    steps: [{ title: "Check", expected: "Everything matches." }],
    ...overrides,
  });
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe("acceptance package files", () => {
  test("reads a package by slug and returns null for a missing or unsafe slug", () => {
    const dir = makeTempDir();
    fs.writeFileSync(path.join(dir, "pricing.json"), packageJson("pricing"));
    expect(readAcceptancePackageFile("pricing", dir)?.slug).toBe("pricing");
    expect(readAcceptancePackageFile("missing", dir)).toBeNull();
    expect(readAcceptancePackageFile("../pricing", dir)).toBeNull();
  });

  test("lists active packages sorted and skips templates and archived ones", () => {
    const dir = makeTempDir();
    fs.writeFileSync(path.join(dir, "zeta.json"), packageJson("zeta"));
    fs.writeFileSync(path.join(dir, "alfa.json"), packageJson("alfa"));
    fs.writeFileSync(path.join(dir, "archived.json"), packageJson("archived", { archived: true }));
    fs.writeFileSync(path.join(dir, "_template.json"), packageJson("template"));
    expect(listAcceptancePackageFiles(dir).map((pkg) => pkg.slug)).toEqual(["alfa", "zeta"]);
  });

  test("fails loudly on a malformed package, naming the file", () => {
    const dir = makeTempDir();
    fs.writeFileSync(path.join(dir, "broken.json"), JSON.stringify({ slug: "broken" }));
    expect(() => listAcceptancePackageFiles(dir)).toThrow(AcceptancePackageError);
    try {
      listAcceptancePackageFiles(dir);
    } catch (error) {
      expect((error as AcceptancePackageError).issues[0]).toContain("broken.json");
    }
  });

  test("refuses a package whose slug differs from the file name", () => {
    const dir = makeTempDir();
    fs.writeFileSync(path.join(dir, "alfa.json"), packageJson("beta"));
    expect(() => readAcceptancePackageFile("alfa", dir)).toThrow(AcceptancePackageError);
  });
});

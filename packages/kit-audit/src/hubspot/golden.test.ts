/** Compatibility proof: see `src/test-kit/golden.ts`. */
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "bun:test";
import { replayGolden, type GoldenFixture } from "../test-kit/golden.ts";

const folder = fileURLToPath(new URL("../../fixtures/golden/", import.meta.url));
const fixtures: GoldenFixture[] = readdirSync(folder)
  .filter((file) => file.endsWith(".json"))
  .sort()
  .map((file) => JSON.parse(readFileSync(folder + file, "utf8")) as GoldenFixture);

describe("golden fixtures of the reference implementation", () => {
  it("has fixtures to compare against", () => {
    expect(fixtures.length).toBeGreaterThanOrEqual(20);
  });

  it.each(fixtures.map((fixture) => [fixture.name, fixture] as const))("%s", (_name, fixture) => {
    replayGolden(fixture, "text");
  });

  it("are reproduced byte for byte under Node, where the records of today were written", async () => {
    const outdir = mkdtempSync(join(tmpdir(), "kit-audit-golden-"));
    try {
      const entry = fileURLToPath(new URL("../test-kit/golden-node.ts", import.meta.url));
      const built = await Bun.build({ entrypoints: [entry], target: "node", outdir });
      const run = Bun.spawnSync(["node", built.outputs[0]!.path, folder]);
      expect(run.stderr.toString()).toBe("");
      expect(run.stdout.toString().trim()).toBe(`node ${fixtures.length}`);
    } finally {
      rmSync(outdir, { recursive: true, force: true });
    }
  });
});

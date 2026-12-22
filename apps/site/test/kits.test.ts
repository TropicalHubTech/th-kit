import { expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { KITS } from "../src/content/kits";
import { SAMPLES } from "../src/content/samples";

test("every package of the kit has an entry with a sample on the site, and every entry its package", () => {
  const packages = readdirSync(new URL("../../../packages", import.meta.url), {
    withFileTypes: true,
  })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);
  expect(KITS.map((kit) => kit.slug).toSorted()).toEqual(packages.toSorted());
  expect(KITS.filter((kit) => !SAMPLES[kit.slug])).toEqual([]);
});

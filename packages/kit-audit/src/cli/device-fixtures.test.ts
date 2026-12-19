import { readFileSync } from "node:fs";
import { expect, it } from "bun:test";
import { buildDeviceFixtures } from "../../scripts/generate-device-fixtures.ts";

it("the synthetic device fixtures are exactly what the generator writes with its fixed seed", () => {
  const fixtures = buildDeviceFixtures();
  expect(fixtures.size).toBe(12);
  for (const [name, fixture] of fixtures) {
    const file = new URL(`../../fixtures/device-health/${name}`, import.meta.url);
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual(fixture);
  }
});

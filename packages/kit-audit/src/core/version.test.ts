import { expect, it } from "bun:test";
import manifest from "../../package.json";
import { AUDIT_VERSION } from "./version.ts";

it("the version in the bundle is the version of the package", () => {
  expect(AUDIT_VERSION).toBe(manifest.version);
});

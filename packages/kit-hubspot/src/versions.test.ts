import { describe, expect, test } from "bun:test";
import { endsWithin, MONITOR_MONTHS, versionEnd, type VersionEnd } from "./versions.ts";

const at = (day: string) => Date.parse(`${day}T00:00:00Z`);
const end = (version: string) => versionEnd(version) as VersionEnd;

describe("HubSpot version dates", () => {
  test("legacy versions end on the announced dates", () => {
    expect(end("v4").endsOn).toBe("2027-03-30");
    for (const version of ["v1", "v2", "v3"]) expect(end(version).endsOn).toBe("2027-09-01");
    expect(versionEnd("v5")).toBeNull();
  });

  test("a date version ends 18 months after it ships, and says the date is inferred", () => {
    expect(end("2026-09")).toMatchObject({ endsOn: "2028-03-01", inferred: true });
    expect(end("2027-03").endsOn).toBe("2028-09-01");
  });

  test("the monthly monitor starts failing nine months before the pinned version ends", () => {
    expect(endsWithin(end("2026-09"), MONITOR_MONTHS, at("2027-05-31"))).toBe(false);
    expect(endsWithin(end("2026-09"), MONITOR_MONTHS, at("2027-06-01"))).toBe(true);
  });

  test("the warning window opens exactly the given months before the end", () => {
    expect(endsWithin(end("v4"), 6, at("2026-09-29"))).toBe(false);
    expect(endsWithin(end("v4"), 6, at("2026-09-30"))).toBe(true);
    expect(endsWithin(end("v4"), 6, at("2029-01-01"))).toBe(true);
  });
});

import { describe, expect, it } from "bun:test";
import { decodeAuditValue, encodeAuditValue } from "./codec.ts";
import { AUDIT_MAX_TEXT_CHARACTERS, DEFAULT_FORMAT_PROFILE as profile } from "./profile.ts";

describe("encodeAuditValue", () => {
  it("writes plain text when it fits the budget, even exactly", () => {
    expect(encodeAuditValue("abc", profile, 3)).toEqual({
      value: "abc",
      compressed: false,
      fits: true,
    });
  });

  it("counts bytes, not characters, against the budget", () => {
    // Four characters, eight bytes in UTF-8.
    const encoded = encodeAuditValue("ããããã".slice(0, 4), profile, 7);
    expect(encoded.compressed).toBe(true);
  });

  it("compresses what does not fit and marks it with the prefix", () => {
    const text = "registro ".repeat(500);
    const encoded = encodeAuditValue(text, profile, 200);
    expect(encoded.compressed).toBe(true);
    expect(encoded.value.startsWith(profile.compressedPrefix)).toBe(true);
    expect(encoded.fits).toBe(true);
    expect(decodeAuditValue(encoded.value, profile)).toBe(text);
  });

  it("says it fits when the compressed value is exactly the budget", () => {
    const text = "registro ".repeat(500);
    const { value } = encodeAuditValue(text, profile, 200);
    expect(encodeAuditValue(text, profile, value.length).fits).toBe(true);
    expect(encodeAuditValue(text, profile, value.length - 1).fits).toBe(false);
  });

  it("refuses without trying a text above the readable ceiling, but not one at it", () => {
    const above = encodeAuditValue("a".repeat(AUDIT_MAX_TEXT_CHARACTERS + 1), profile);
    expect(above).toEqual({ value: "", compressed: false, fits: false });
    const at = encodeAuditValue("a".repeat(AUDIT_MAX_TEXT_CHARACTERS), profile);
    expect(at.value).not.toBe("");
    expect(at.compressed).toBe(true);
    expect(at.fits).toBe(true);
  });
});

describe("decodeAuditValue", () => {
  it("returns plain values as they are and empty for nothing", () => {
    expect(decodeAuditValue("plain", profile)).toBe("plain");
    expect(decodeAuditValue(undefined, profile)).toBe("");
    expect(decodeAuditValue(null, profile)).toBe("");
  });

  it("returns null for a corrupt compressed value instead of throwing", () => {
    expect(decodeAuditValue(`${profile.compressedPrefix}not-gzip`, profile)).toBeNull();
  });

  it("reads the extra prefixes accepted on read", () => {
    const custom = { ...profile, readPrefixes: ["old-gzip:"] };
    const packed = encodeAuditValue("x".repeat(2000), profile, 10).value;
    const legacy = `old-gzip:${packed.slice(profile.compressedPrefix.length)}`;
    expect(decodeAuditValue(legacy, custom)).toBe("x".repeat(2000));
  });
});

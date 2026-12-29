import { describe, expect, test } from "bun:test";

import {
  acceptanceAccessHashForScope,
  createAcceptanceAccessSession,
  deriveAcceptanceAccessCode,
  formatAcceptanceAccessCode,
  hashAcceptanceAccessCode,
  normalizeAcceptanceAccessCode,
  verifyAcceptanceAccessCode,
  verifyAcceptanceAccessSession,
} from "./access.ts";

const SECRET = "a-secret-with-enough-characters-for-preview-access";

describe("acceptance access", () => {
  test("derives one stable code per scope and another code for another scope", () => {
    const first = deriveAcceptanceAccessCode(SECRET, "pr-123");
    expect(first).toBe(deriveAcceptanceAccessCode(SECRET, "pr-123"));
    expect(first).toMatch(/^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
    expect(deriveAcceptanceAccessCode(SECRET, "pr-124")).not.toBe(first);
    expect(deriveAcceptanceAccessCode(`${SECRET}-other`, "pr-123")).not.toBe(first);
    expect(() => deriveAcceptanceAccessCode("short", "pr-123")).toThrow();
    expect(() => deriveAcceptanceAccessCode(SECRET, " ")).toThrow();
  });

  test("formats and verifies a code regardless of case, spaces and hyphen", () => {
    const code = deriveAcceptanceAccessCode(SECRET, "pr-123");
    const expectedHash = acceptanceAccessHashForScope(SECRET, "pr-123");
    expect(expectedHash).toBe(hashAcceptanceAccessCode(code));
    expect(formatAcceptanceAccessCode(code.toLowerCase().replace("-", " "))).toBe(code);
    expect(normalizeAcceptanceAccessCode(` ${code.toLowerCase()} `)).toBe(code.replace("-", ""));
    expect(verifyAcceptanceAccessCode(code, expectedHash)).toBe(true);
    expect(verifyAcceptanceAccessCode(code.toLowerCase(), expectedHash)).toBe(true);
    expect(verifyAcceptanceAccessCode(code.replace("-", ""), expectedHash)).toBe(true);
    expect(
      verifyAcceptanceAccessCode(deriveAcceptanceAccessCode(SECRET, "pr-124"), expectedHash),
    ).toBe(false);
    expect(verifyAcceptanceAccessCode("", expectedHash)).toBe(false);
    expect(verifyAcceptanceAccessCode(`${code}!`, expectedHash)).toBe(false);
    expect(verifyAcceptanceAccessCode(code, "")).toBe(false);
  });

  test("issues a session for one scope and refuses expiry, tampering or another scope", () => {
    const expectedHash = acceptanceAccessHashForScope(SECRET, "pr-123");
    const now = 1_800_000_000;
    const token = createAcceptanceAccessSession({ scope: "pr-123", expectedHash, nowSeconds: now });
    expect(
      verifyAcceptanceAccessSession(token, { scope: "pr-123", expectedHash, nowSeconds: now + 60 }),
    ).toBe(true);
    expect(
      verifyAcceptanceAccessSession(token, {
        scope: "pr-123",
        expectedHash,
        nowSeconds: now + 13 * 60 * 60,
      }),
    ).toBe(false);
    expect(
      verifyAcceptanceAccessSession(token, { scope: "pr-124", expectedHash, nowSeconds: now + 60 }),
    ).toBe(false);
    expect(
      verifyAcceptanceAccessSession(token, {
        scope: "pr-123",
        expectedHash: acceptanceAccessHashForScope(SECRET, "pr-124"),
        nowSeconds: now + 60,
      }),
    ).toBe(false);
    expect(
      verifyAcceptanceAccessSession(`${token.slice(0, -1)}x`, {
        scope: "pr-123",
        expectedHash,
        nowSeconds: now + 60,
      }),
    ).toBe(false);
    expect(
      verifyAcceptanceAccessSession(undefined, { scope: "pr-123", expectedHash, nowSeconds: now }),
    ).toBe(false);
  });
});

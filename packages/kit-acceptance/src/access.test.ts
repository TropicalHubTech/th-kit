import { describe, expect, test } from "bun:test";

import { createHmac } from "node:crypto";

import {
  ACCEPTANCE_PASS_MAX_TTL_SECONDS,
  ACCEPTANCE_PASS_TTL_SECONDS,
  acceptanceAccessHashForScope,
  createAcceptanceAccessSession,
  createAcceptancePass,
  deriveAcceptanceAccessCode,
  deriveAcceptancePassKey,
  formatAcceptanceAccessCode,
  hashAcceptanceAccessCode,
  normalizeAcceptanceAccessCode,
  verifyAcceptanceAccessCode,
  verifyAcceptanceAccessSession,
  verifyAcceptancePass,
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

describe("acceptance pass", () => {
  const now = 1_800_000_000;
  const key = deriveAcceptancePassKey(SECRET, "pr-123");
  const claims = {
    key,
    scope: "pr-123",
    slug: "pricing-check",
    destination: "https://preview.example.com/deals/123?tab=quotation#total",
    nowSeconds: now,
  };
  const check = {
    key,
    scope: "pr-123",
    origin: "https://preview.example.com",
    nowSeconds: now + 5,
  };

  test("derives one key per scope from the server secret", () => {
    expect(deriveAcceptancePassKey(SECRET, " pr-123 ")).toBe(key);
    expect(deriveAcceptancePassKey(SECRET, "pr-124")).not.toBe(key);
    expect(deriveAcceptancePassKey(`${SECRET}-other`, "pr-123")).not.toBe(key);
    expect(() => deriveAcceptancePassKey("short", "pr-123")).toThrow("32 characters");
    expect(() => deriveAcceptancePassKey(SECRET, " ")).toThrow("scope");
  });

  test("carries one delivery to one address for a short time", () => {
    const pass = createAcceptancePass(claims);
    expect(verifyAcceptancePass(pass, check)).toEqual({
      slug: "pricing-check",
      destination: "https://preview.example.com/deals/123?tab=quotation#total",
      id: expect.any(String),
      expiresAt: now + ACCEPTANCE_PASS_TTL_SECONDS,
    });
    const id = (token: string) => verifyAcceptancePass(token, check)?.id;
    expect(id(createAcceptancePass(claims))).not.toBe(id(pass));
    expect(
      verifyAcceptancePass(pass, { ...check, nowSeconds: now + ACCEPTANCE_PASS_TTL_SECONDS }),
    ).not.toBeNull();
    expect(
      verifyAcceptancePass(pass, { ...check, nowSeconds: now + ACCEPTANCE_PASS_TTL_SECONDS + 1 }),
    ).toBeNull();
  });

  test("is refused for another scope, key or preview address", () => {
    const pass = createAcceptancePass(claims);
    for (const changed of [
      { scope: "pr-124" },
      { key: deriveAcceptancePassKey(SECRET, "pr-124") },
      { key: "" },
      { origin: "https://other.example.com" },
      { origin: "http://preview.example.com" },
      { origin: "not an address" },
    ]) {
      expect(verifyAcceptancePass(pass, { ...check, ...changed })).toBeNull();
    }
  });

  test("is refused when missing or tampered with", () => {
    const pass = createAcceptancePass(claims);
    const [payload, signature] = pass.split(".") as [string, string];
    const other = createAcceptancePass({
      ...claims,
      destination: "https://preview.example.com/admin",
    }).split(".")[0];
    for (const token of [
      undefined,
      "",
      payload,
      `${other}.${signature}`,
      `${payload}.${signature.slice(0, -2)}`,
      `${pass}.extra`,
    ]) {
      expect(verifyAcceptancePass(token, check)).toBeNull();
    }
  });

  test("is not a session, and a session is not a pass", () => {
    const expectedHash = acceptanceAccessHashForScope(SECRET, "pr-123");
    const pass = createAcceptancePass(claims);
    const session = createAcceptanceAccessSession({
      scope: "pr-123",
      expectedHash,
      nowSeconds: now,
    });
    expect(
      verifyAcceptanceAccessSession(pass, { scope: "pr-123", expectedHash, nowSeconds: now }),
    ).toBe(false);
    expect(verifyAcceptancePass(session, check)).toBeNull();
    expect(verifyAcceptancePass(session, { ...check, key: expectedHash })).toBeNull();
  });

  test("never lives longer than the maximum, even when signed with the right key", () => {
    expect(() =>
      createAcceptancePass({ ...claims, ttlSeconds: ACCEPTANCE_PASS_MAX_TTL_SECONDS + 1 }),
    ).toThrow("ttlSeconds");
    expect(() => createAcceptancePass({ ...claims, ttlSeconds: 0 })).toThrow("ttlSeconds");
    const payload = Buffer.from(
      JSON.stringify({
        s: "pr-123",
        p: "pricing-check",
        d: claims.destination,
        e: now + 24 * 60 * 60,
        j: "forged",
      }),
    ).toString("base64url");
    const signature = createHmac("sha256", key)
      .update(`acceptance-pass.${payload}`)
      .digest("base64url");
    expect(verifyAcceptancePass(`${payload}.${signature}`, check)).toBeNull();
  });

  test("goes only to https addresses, or to this machine in development", () => {
    for (const destination of [
      "/deals/123",
      "http://preview.example.com/",
      "javascript:alert(1)",
      "https://user:password@preview.example.com/",
    ]) {
      expect(() => createAcceptancePass({ ...claims, destination })).toThrow("destination");
    }
    const local = createAcceptancePass({ ...claims, destination: "http://localhost:3000/deals/1" });
    expect(
      verifyAcceptancePass(local, { ...check, origin: "http://localhost:3000" })?.destination,
    ).toBe("http://localhost:3000/deals/1");
    expect(() => createAcceptancePass({ ...claims, slug: "Bad Slug" })).toThrow("slug");
    expect(() => createAcceptancePass({ ...claims, scope: " " })).toThrow("scope");
    expect(() => createAcceptancePass({ ...claims, key: "" })).toThrow("key");
  });
});

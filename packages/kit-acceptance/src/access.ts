// Per-preview access: one code per scope (for example one pull request), stable across deploys of that scope and
// different from every other scope. The code is derived from a server secret; the application checks its hash and
// keeps a short signed cookie after the reviewer enters it.

import { createHash, createHmac, timingSafeEqual } from "node:crypto";

/** Cookie name suggested for the signed access session; the application may use another name or store. */
export const ACCEPTANCE_ACCESS_COOKIE = "th_acceptance_access";

/** How long a signed access session stays valid after the reviewer enters the code. */
export const ACCEPTANCE_ACCESS_SESSION_TTL_SECONDS = 12 * 60 * 60;

const ACCESS_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const ACCESS_CODE_LENGTH = 8;
const ACCESS_CODE_GROUP = 4;
const MIN_SECRET_LENGTH = 32;
const ACCESS_CODE_PATTERN = new RegExp(`^[${ACCESS_ALPHABET}]{${ACCESS_CODE_LENGTH}}$`);

/** Uppercase letters and digits, without spaces and hyphens; other characters are left so the check refuses them. */
export function normalizeAcceptanceAccessCode(input: string): string {
  return input
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, "");
}

/** Formats an eight-character code as `XXXX-XXXX`; any other text comes back normalized. */
export function formatAcceptanceAccessCode(input: string): string {
  const code = normalizeAcceptanceAccessCode(input);
  if (code.length !== ACCESS_CODE_LENGTH) return code;
  return `${code.slice(0, ACCESS_CODE_GROUP)}-${code.slice(ACCESS_CODE_GROUP)}`;
}

/**
 * Derives the access code of a scope from the server secret: the same scope always gets the same code, and another
 * scope or secret gets another code. Use the pull request scope in the workflow and in the preview, so every commit
 * of a pull request keeps one code.
 */
export function deriveAcceptanceAccessCode(secret: string, scope: string): string {
  if (secret.length < MIN_SECRET_LENGTH) {
    throw new Error(`acceptance access secret needs at least ${MIN_SECRET_LENGTH} characters.`);
  }
  const normalizedScope = scope.trim();
  if (!normalizedScope) throw new Error("acceptance access scope is required.");
  const digest = createHmac("sha256", secret)
    .update(`acceptance-access:${normalizedScope}`)
    .digest();
  let raw = "";
  for (let index = 0; index < ACCESS_CODE_LENGTH; index += 1) {
    raw += ACCESS_ALPHABET[(digest[index] ?? 0) % ACCESS_ALPHABET.length];
  }
  return formatAcceptanceAccessCode(raw);
}

/** SHA-256 of the normalized code: the value the preview configuration can hold instead of the code itself. */
export function hashAcceptanceAccessCode(code: string): string {
  return createHash("sha256").update(normalizeAcceptanceAccessCode(code)).digest("hex");
}

/** Hash of the code derived for a scope, ready to configure in the preview of that scope. */
export function acceptanceAccessHashForScope(secret: string, scope: string): string {
  return hashAcceptanceAccessCode(deriveAcceptanceAccessCode(secret, scope));
}

function sameText(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Checks the code the reviewer typed against the configured hash in constant time. */
export function verifyAcceptanceAccessCode(input: string, expectedHash: string): boolean {
  const code = normalizeAcceptanceAccessCode(input);
  if (!ACCESS_CODE_PATTERN.test(code) || !expectedHash) return false;
  return sameText(hashAcceptanceAccessCode(code), expectedHash);
}

export interface AcceptanceAccessSessionInput {
  /** The scope the code belongs to, such as a pull request identifier. */
  scope: string;
  /** Hash of the accepted code; also keys the session signature. */
  expectedHash: string;
  nowSeconds: number;
  ttlSeconds?: number;
}

function signAccessSession(payload: string, expectedHash: string): string {
  return createHmac("sha256", expectedHash).update(payload).digest("base64url");
}

/** Issues the signed cookie value kept after the reviewer enters the right code. */
export function createAcceptanceAccessSession(input: AcceptanceAccessSessionInput): string {
  const ttl = input.ttlSeconds ?? ACCEPTANCE_ACCESS_SESSION_TTL_SECONDS;
  const payload = Buffer.from(
    JSON.stringify({ s: input.scope, e: input.nowSeconds + ttl }),
  ).toString("base64url");
  return `${payload}.${signAccessSession(payload, input.expectedHash)}`;
}

export interface AcceptanceAccessSessionCheck {
  scope: string;
  expectedHash: string;
  nowSeconds: number;
}

/** True when the cookie was issued for this scope and hash and has not expired. */
export function verifyAcceptanceAccessSession(
  token: string | undefined,
  input: AcceptanceAccessSessionCheck,
): boolean {
  if (!token || !input.expectedHash) return false;
  const [payload, signature, extra] = token.split(".");
  if (!payload || !signature || extra !== undefined) return false;
  const expected = Buffer.from(signAccessSession(payload, input.expectedHash));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return false;
  try {
    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as {
      s?: unknown;
      e?: unknown;
    };
    return parsed.s === input.scope && typeof parsed.e === "number" && parsed.e >= input.nowSeconds;
  } catch {
    return false;
  }
}

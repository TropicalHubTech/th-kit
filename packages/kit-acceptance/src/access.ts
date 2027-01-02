// Per-preview access: one code per scope (for example one pull request), stable across deploys of that scope and
// different from every other scope. The code is derived from a server secret; the application checks its hash and
// keeps a short signed cookie after the reviewer enters it. An application where the reviewer is already signed in
// sends a pass instead of the code: signed, short and bound to one delivery and one address.

import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

import { ACCEPTANCE_SLUG_PATTERN } from "./package.ts";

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

function requireSecretAndScope(secret: string, scope: string): string {
  if (secret.length < MIN_SECRET_LENGTH) {
    throw new Error(`acceptance access secret needs at least ${MIN_SECRET_LENGTH} characters.`);
  }
  const normalizedScope = scope.trim();
  if (!normalizedScope) throw new Error("acceptance access scope is required.");
  return normalizedScope;
}

/**
 * Derives the access code of a scope from the server secret: the same scope always gets the same code, and another
 * scope or secret gets another code. Use the pull request scope in the workflow and in the preview, so every commit
 * of a pull request keeps one code.
 */
export function deriveAcceptanceAccessCode(secret: string, scope: string): string {
  const normalizedScope = requireSecretAndScope(secret, scope);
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

/** How long a pass is accepted by default: enough to follow a click, too short to be worth keeping. */
export const ACCEPTANCE_PASS_TTL_SECONDS = 60;

/** The longest life a pass can be given, and the longest a preview accepts. */
export const ACCEPTANCE_PASS_MAX_TTL_SECONDS = 5 * 60;

/** How far the clock of the application may run ahead of the clock of the preview. */
const PASS_CLOCK_SKEW_SECONDS = 30;

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * The key that signs and checks the passes of one scope. The application derives it from the server secret; the preview
 * of the scope is configured with the key only, so what it holds opens no other preview.
 */
export function deriveAcceptancePassKey(secret: string, scope: string): string {
  return createHmac("sha256", secret)
    .update(`acceptance-pass-key:${requireSecretAndScope(secret, scope)}`)
    .digest("base64url");
}

function passDestination(value: unknown): URL | null {
  if (typeof value !== "string" || !URL.canParse(value)) return null;
  const url = new URL(value);
  const secure =
    url.protocol === "https:" || (url.protocol === "http:" && LOOPBACK_HOSTS.has(url.hostname));
  return secure && !url.username && !url.password ? url : null;
}

const signPass = (payload: string, key: string): string =>
  createHmac("sha256", key).update(`acceptance-pass.${payload}`).digest("base64url");

export interface AcceptancePassInput {
  /** `deriveAcceptancePassKey(secret, scope)`. */
  key: string;
  scope: string;
  /** The package the reviewer is opening. */
  slug: string;
  /** Full address to open in the preview: `https://`, or `http://` on this machine. */
  destination: string;
  nowSeconds: number;
  /** At most `ACCEPTANCE_PASS_MAX_TTL_SECONDS`. */
  ttlSeconds?: number;
}

/**
 * Issues the pass that opens a preview without asking for its code. Issue it on the click, after the application has
 * checked that the signed-in person may review this delivery, with a destination from your own data, and send it in the
 * body of a POST so it stays out of addresses and logs.
 */
export function createAcceptancePass(input: AcceptancePassInput): string {
  const scope = input.scope.trim();
  if (!scope) throw new Error("acceptance pass scope is required.");
  if (input.key.length < MIN_SECRET_LENGTH) {
    throw new Error("acceptance pass key comes from deriveAcceptancePassKey(secret, scope).");
  }
  if (!ACCEPTANCE_SLUG_PATTERN.test(input.slug)) {
    throw new Error("acceptance pass slug is the slug of a package.");
  }
  const destination = passDestination(input.destination);
  if (!destination) {
    throw new Error("acceptance pass destination is a full https:// address without credentials.");
  }
  const ttl = input.ttlSeconds ?? ACCEPTANCE_PASS_TTL_SECONDS;
  if (!(ttl > 0 && ttl <= ACCEPTANCE_PASS_MAX_TTL_SECONDS)) {
    throw new Error(
      `acceptance pass ttlSeconds is between 1 and ${ACCEPTANCE_PASS_MAX_TTL_SECONDS}.`,
    );
  }
  const payload = Buffer.from(
    JSON.stringify({
      s: scope,
      p: input.slug,
      d: destination.href,
      e: input.nowSeconds + ttl,
      j: randomBytes(16).toString("base64url"),
    }),
  ).toString("base64url");
  return `${payload}.${signPass(payload, input.key)}`;
}

export interface AcceptancePassCheck {
  /** The key configured in this preview. */
  key: string;
  /** The scope of this preview, from its own configuration, not from the request. */
  scope: string;
  /** The public origin of this preview, from its own configuration, not from the request. */
  origin: string;
  nowSeconds: number;
}

export interface AcceptancePass {
  slug: string;
  /** Where to send the reviewer: always an address of the checked origin. */
  destination: string;
  /** Unique per pass: remember it until `expiresAt` to accept each pass once. */
  id: string;
  expiresAt: number;
}

/** What a pass grants in this preview, or null when it is missing, expired, altered or meant for another place. */
export function verifyAcceptancePass(
  token: string | undefined,
  input: AcceptancePassCheck,
): AcceptancePass | null {
  if (!token || input.key.length < MIN_SECRET_LENGTH || !URL.canParse(input.origin)) return null;
  const [payload, signature, extra] = token.split(".");
  if (!payload || !signature || extra !== undefined) return null;
  if (!sameText(signature, signPass(payload, input.key))) return null;
  let claims: { s?: unknown; p?: unknown; d?: unknown; e?: unknown; j?: unknown };
  try {
    claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as typeof claims;
  } catch {
    return null;
  }
  const { s, p, d, e, j } = claims;
  const destination = passDestination(d);
  if (s !== input.scope.trim() || typeof p !== "string" || typeof j !== "string") return null;
  if (typeof e !== "number" || e < input.nowSeconds) return null;
  if (e - input.nowSeconds > ACCEPTANCE_PASS_MAX_TTL_SECONDS + PASS_CLOCK_SKEW_SECONDS) return null;
  if (destination?.origin !== new URL(input.origin).origin) return null;
  return { slug: p, destination: destination.href, id: j, expiresAt: e };
}

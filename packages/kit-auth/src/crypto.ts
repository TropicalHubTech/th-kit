import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";

/** 256 random bits as base64url: session tokens and browser tokens. */
export const generateToken = (): string => randomBytes(32).toString("base64url");

/** The shape of `generateToken`: anything else a browser sends back is ignored. */
export const TOKEN_PATTERN = /^[\w-]{43}$/;

/** A high-entropy token needs no key: its plain hash cannot be searched. */
export const hashToken = (token: string): string =>
  createHash("sha256").update(`token:${token}`).digest("hex");

/**
 * A keyed hash for values with little entropy (codes, e-mails, addresses): without the secret, a copy of the database does not
 * allow trying every value. `label` keeps each use of the secret apart from the others.
 */
export const keyedHash = (secret: string, label: string, value: string): string =>
  createHmac("sha256", secret).update(`${label}\0${value}`).digest("hex");

/** A uniformly random numeric code (`randomInt` is unbiased). */
export function generateCode(digits: number): string {
  let code = "";
  for (let index = 0; index < digits; index++) code += String(randomInt(0, 10));
  return code;
}

/** Compares two hex digests in constant time. */
export function safeEqualHex(left: string, right: string): boolean {
  const a = Buffer.from(left, "hex");
  const b = Buffer.from(right, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}

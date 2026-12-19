/** Text to property value and back: plain while it fits, gzip + base64 when not. */
import { gunzipSync, gzipSync } from "node:zlib";
import {
  AUDIT_GZIP_LEVEL,
  AUDIT_MAX_DECODED_BYTES,
  AUDIT_MAX_TEXT_CHARACTERS,
  type AuditFormatProfile,
} from "./profile.ts";

/** Result of `encodeAuditValue`. */
export type EncodedAuditValue = {
  /** Text to write: plain, or the prefix plus gzip + base64; empty when the text is too large. */
  value: string;
  /** `true` when `value` is gzip-compressed. */
  compressed: boolean;
  /** The value fits the budget and the text is not above what can be read back. */
  fits: boolean;
};

function storedSize(text: string): number {
  return Math.max(text.length, Buffer.byteLength(text, "utf8"));
}

/** The prefix this value starts with (write prefix first), if any. */
function matchingPrefix(value: string, profile: AuditFormatProfile): string | undefined {
  return [profile.compressedPrefix, ...profile.readPrefixes].find((prefix) =>
    value.startsWith(prefix),
  );
}

export function isCompressedAuditValue(value: string, profile: AuditFormatProfile): boolean {
  return matchingPrefix(value, profile) !== undefined;
}

/**
 * Encodes record text as a property value: plain while it fits `budget`,
 * gzip + base64 when not. `budget` defaults to `profile.storedBudget`.
 */
export function encodeAuditValue(
  text: string,
  profile: AuditFormatProfile,
  budget: number = profile.storedBudget,
): EncodedAuditValue {
  if (text.length > AUDIT_MAX_TEXT_CHARACTERS) {
    // Not even tried: it is already known that it must not be written.
    return { value: "", compressed: false, fits: false };
  }
  if (storedSize(text) <= budget) {
    return { value: text, compressed: false, fits: true };
  }
  const packed = gzipSync(Buffer.from(text, "utf8"), {
    level: AUDIT_GZIP_LEVEL,
  }).toString("base64");
  const value = `${profile.compressedPrefix}${packed}`;
  return { value, compressed: true, fits: value.length <= budget };
}

/**
 * Decodes a stored property value back to record text (plain values pass
 * through). Returns `null` when the compressed content is corrupt: the caller
 * decides, it never throws.
 */
export function decodeAuditValue(raw: unknown, profile: AuditFormatProfile): string | null {
  const value = String(raw ?? "");
  const prefix = matchingPrefix(value, profile);
  if (prefix === undefined) return value;
  try {
    const bytes = Buffer.from(value.slice(prefix.length), "base64");
    return gunzipSync(bytes, {
      maxOutputLength: AUDIT_MAX_DECODED_BYTES,
    }).toString("utf8");
  } catch {
    return null;
  }
}

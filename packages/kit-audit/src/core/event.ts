/**
 * Audit vocabulary: what an event is, the limits and the text cleaning.
 *
 * Pure: no DOM, no network, no clock.
 */
import type { AuditLocale } from "./locale.ts";

/**
 * Category of an audit event; decides how it is grouped, repeated and flushed.
 *
 * `device`, `bench` and `health` are the opt-in device telemetry kinds (see
 * `docs/device-health.md`): a destination that validates kinds must be updated
 * before a screen starts sending them.
 */
export type AuditKind =
  | "open"
  | "click"
  | "edit"
  | "remote"
  | "api"
  | "error"
  | "warn"
  | "info"
  | "nav"
  | "device"
  | "bench"
  | "health";

/** Every `AuditKind` value, for validation and iteration. */
export const AUDIT_KINDS: readonly AuditKind[] = [
  "open",
  "click",
  "edit",
  "remote",
  "api",
  "error",
  "warn",
  "info",
  "nav",
  "device",
  "bench",
  "health",
];

/** A fact of the session, already as a human sentence. `n` is the arrival order in the session. */
export type AuditEvent = {
  /** Order number in the session, assigned when the event leaves the buffer; the destination uses it to drop duplicates. */
  n: number;
  /** When the event happened, in epoch milliseconds. */
  at: number;
  /** Category of the event. */
  kind: AuditKind;
  /** Human sentence, already redacted and capped by `AUDIT_LIMITS.textCharacters`. */
  text: string;
};

/** Version of the batch contract. Optional on read: a batch without it is version 1. */
export const AUDIT_SCHEMA_VERSION = 1;

/** What the screen (or the server) sends to the destination: new events of one session. */
export type AuditBatch = {
  /** Version of the batch contract; absent means version 1. */
  schemaVersion?: typeof AUDIT_SCHEMA_VERSION;
  /** Identifier of the session that produced the events. */
  sessionId: string;
  /** When this batch was sent, in epoch milliseconds. */
  sentAt: number;
  /** When the session was opened, in epoch milliseconds. */
  openedAt: number;
  /** Declared by the caller and never verified: says who it claimed to be. */
  userId: string;
  /** Only outside production; the destination resolves the name there. */
  userName?: string;
  /** Version of the host app that produced the events. */
  version: string;
  /** Window size (`1366x650`) for a browser; empty for other sources. */
  screen: string;
  /** Where the events were produced; absent when unknown. */
  source?: "browser" | "node";
  /** New events of the session, in order number order. */
  events: AuditEvent[];
};

/** Size limits of events, buffer and batches (characters and counts, not bytes). */
export const AUDIT_LIMITS = {
  /** Text of one event (the destination cuts at the same point). */
  textCharacters: 320,
  /** How much is kept waiting to be sent; above it the oldest leaves. */
  bufferEvents: 400,
  /** Events per batch (the API accepts up to 200). */
  batchEvents: 120,
  /** Batch size in characters: even at 3 bytes each it fits the `keepalive` (64 KiB). */
  batchCharacters: 20_000,
  /** The destination refuses order numbers above this: the session stops recording. */
  maxEventNumber: 1_000_000,
} as const;

/** Delays and intervals of the recorder, all in milliseconds. */
export const AUDIT_TIMING = {
  /** Normal interval between batches, when there is a new event. */
  flushIntervalMs: 12_000,
  /** An error goes soon: the tab may be closed right after. */
  errorFlushDelayMs: 1_500,
  /** A storm of errors writes at most once per this interval. */
  errorFlushMinGapMs: 5_000,
  /** A lot of accumulated events does not wait for the interval either. */
  busyFlushDelayMs: 1_000,
  /** The same click repeated in this window becomes "×N". */
  repeatWindowMs: 1_500,
  /** Typing in the same field becomes one edit. */
  editQuietMs: 1_200,
  /** First wait after a failed send; doubles on each consecutive failure. */
  retryBaseMs: 5_000,
  /** Upper bound of the retry wait. */
  retryMaxMs: 60_000,
  /** How long a send may take before an adapter gives up on it. */
  sendTimeoutMs: 15_000,
} as const;

/** Number of buffered events that brings the next batch forward (`AUDIT_TIMING.busyFlushDelayMs`). */
export const AUDIT_BUSY_THRESHOLD = 60;

/** Control, DEL, C1 and the Unicode line separators become a space. */
function isControlCharacter(code: number): boolean {
  return code < 32 || (code >= 127 && code <= 159) || code === 0x2028 || code === 0x2029;
}

function withoutControlCharacters(text: string): string {
  let out = "";
  for (const character of text) {
    out += isControlCharacter(character.codePointAt(0)!) ? " " : character;
  }
  return out;
}

/** Privacy hook: receives a text and returns the text that may be recorded; if it throws, nothing is recorded. */
export type TextSanitizer = (text: string) => string;

function oneLine(value: unknown): string {
  return withoutControlCharacters(String(value ?? ""))
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Turns any value into one-line text without control characters, capped with an ellipsis.
 *
 * With `sanitize`, the text is redacted BEFORE the cut, so an e-mail or phone
 * split by the limit can never leave half a value behind. A sanitizer that
 * throws yields an empty text (never the raw one).
 *
 * @param value Anything; `null` and `undefined` become an empty text.
 * @param max Maximum length including the ellipsis. Default: `AUDIT_LIMITS.textCharacters`.
 * @param sanitize Optional privacy hook applied before the cut. Default: none.
 * @example
 * clipAuditText('  a\nb  ') // 'a b'
 * clipAuditText('abcdef', 4) // 'abc…'
 */
export function clipAuditText(
  value: unknown,
  max: number = AUDIT_LIMITS.textCharacters,
  sanitize?: TextSanitizer,
): string {
  let text = oneLine(value);
  if (sanitize) {
    try {
      text = oneLine(sanitize(text));
    } catch {
      return "";
    }
  }
  if (text.length <= max) return text;
  return `${text.slice(0, Math.max(0, max - 1))}…`;
}

/**
 * Formats a value as it appears in the record: empty is the locale's "empty",
 * booleans and numbers use the locale words, and text is quoted and cut.
 *
 * @param value The raw field value.
 * @param locale Words for empty, yes, no and invalid numbers.
 * @param max Maximum length of a text value. Default: 40.
 * @param sanitize Optional privacy hook applied to text before the cut. Default: none.
 */
export function formatAuditValue(
  value: unknown,
  locale: AuditLocale,
  max = 40,
  sanitize?: TextSanitizer,
): string {
  if (value === undefined || value === null || value === "") {
    return locale.emptyValue;
  }
  if (typeof value === "boolean") {
    return value ? locale.yesValue : locale.noValue;
  }
  if (typeof value === "number") {
    return Number.isFinite(value)
      ? String(value).replace(".", locale.decimalSeparator)
      : locale.invalidNumber;
  }
  return `"${clipAuditText(value, max, sanitize)}"`;
}

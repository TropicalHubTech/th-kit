/** Text cleaning and the clock printed in the record (zone of the profile). */
import type { AuditFormatProfile } from "./profile.ts";

function isControlCharacter(code: number): boolean {
  return code < 32 || (code >= 127 && code <= 159) || code === 0x2028 || code === 0x2029;
}

/**
 * Cleans text for the record: one line, no control characters, capped with an
 * ellipsis. `max` defaults to `profile.maxTextCharacters`.
 */
export function cleanAuditText(
  value: unknown,
  profile: AuditFormatProfile,
  max: number = profile.maxTextCharacters,
): string {
  let spaced = "";
  for (const character of String(value ?? "")) {
    spaced += isControlCharacter(character.codePointAt(0) ?? 0) ? " " : character;
  }
  const text = spaced.toWellFormed().replace(/\s+/g, " ").trim();
  if (text.length <= max) return text;
  // A cut in the middle of an emoji leaves a lone surrogate; make it whole again.
  return `${text.slice(0, Math.max(0, max - 1)).toWellFormed()}…`;
}

/** Header field: without the separators the format uses. */
export function cleanHeaderField(value: unknown, max: number, profile: AuditFormatProfile): string {
  return cleanAuditText(value, profile, max)
    .replace(/[·()]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function zonedParts(ms: number, timeZone: string): Record<string, string> {
  let format = formatters.get(timeZone);
  if (!format) {
    format = new Intl.DateTimeFormat("pt-BR", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    formatters.set(timeZone, format);
  }
  const parts: Record<string, string> = {};
  for (const part of format.formatToParts(new Date(ms))) {
    parts[part.type] = part.value;
  }
  return parts;
}

/** Formats a timestamp (ms) as `HH:MM:SS` in the time zone of the profile. */
export function formatAuditClock(ms: number, profile: AuditFormatProfile): string {
  const p = zonedParts(ms, profile.timeZone);
  return `${p["hour"]}:${p["minute"]}:${p["second"]}`;
}

/** Formats a timestamp (ms) as `dd/MM/yyyy` in the time zone of the profile. */
export function formatAuditDate(ms: number, profile: AuditFormatProfile): string {
  const p = zonedParts(ms, profile.timeZone);
  return `${p["day"]}/${p["month"]}/${p["year"]}`;
}

/** Formats a timestamp (ms) as `dd/MM/yyyy HH:MM:SS` in the time zone of the profile. */
export function formatAuditDateTime(ms: number, profile: AuditFormatProfile): string {
  return `${formatAuditDate(ms, profile)} ${formatAuditClock(ms, profile)}`;
}

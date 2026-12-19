/** One event line of the record, taken apart. Tolerant: unknown text gives `null`. */
import type { AuditKind } from "../core/index.ts";
import { DATE_MARK } from "./model.ts";
import type { AuditFormatProfile } from "./profile.ts";

/** Origin mark of a line from the client session, written by `mergeSiblingSessions` (same width as the server mark). */
export const CLIENT_ORIGIN_MARK = "[tela]";
/** Origin mark of a line from the server session, written by `mergeSiblingSessions`. */
export const SERVER_ORIGIN_MARK = "[srv] ";

/** Where a line came from: the screen or the server. */
export type AuditOrigin = "client" | "server";

/** One event line of the record, taken apart. */
export type AuditLine = {
  /** `HH:MM:SS`. */
  time: string;
  /** Origin mark of a merged line; `null` when the line has no mark. */
  origin: AuditOrigin | null;
  /** `null` when the label is not one of the profile. */
  kind: AuditKind | null;
  /** Label as printed in the record. */
  label: string;
  /** Event text after the label, already cleaned when written. */
  text: string;
};

const TIMED = /^(\d\d:\d\d:\d\d) (?:(\[tela\]|\[srv\]) +)?(\S+)(?: +(.*))?$/;

/** Parses one timed event line of the record; `null` when the text is not an event line. */
export function parseAuditLine(line: string, profile: AuditFormatProfile): AuditLine | null {
  const match = TIMED.exec(line);
  if (!match) return null;
  const label = match[3] ?? "";
  const kind =
    (Object.keys(profile.labels) as AuditKind[]).find(
      (candidate) => profile.labels[candidate] === label,
    ) ?? null;
  return {
    time: match[1] ?? "",
    origin: match[2] === undefined ? null : match[2] === CLIENT_ORIGIN_MARK ? "client" : "server",
    kind,
    label,
    text: match[4] ?? "",
  };
}

/** Returns the `dd/MM/yyyy` of a date mark line (`--- dd/MM/yyyy`), or `null` when the line is not one. */
export function dateOfMark(line: string): string | null {
  return DATE_MARK.exec(line)?.[1] ?? null;
}

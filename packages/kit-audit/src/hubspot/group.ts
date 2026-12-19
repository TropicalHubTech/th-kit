/**
 * Reader-side grouping of repeated error lines: the same error seen N times in
 * a session becomes one entry with its count and last time. Nothing is written
 * back; the stored record keeps every line.
 */
import type { AuditKind } from "../core/index.ts";
import { dateOfMark, parseAuditLine } from "./line.ts";
import { OMITTED_LINES, type AuditLog } from "./model.ts";
import type { AuditFormatProfile } from "./profile.ts";

/** Kinds whose repeated lines are grouped. */
const GROUPED_KINDS: ReadonlySet<AuditKind> = new Set(["error"]);

/** Trailing repeat counter the collector already folded in (`(×3)`; it only ever writes `×`). */
export const FOLDED_COUNT = /\s*\(×(\d+)\)$/;

/** A line of a session (continuations included) or a group of identical ones. */
export type GroupedEntry = {
  /** Printed lines of the first occurrence (continuations included). */
  lines: string[];
  /** `dd/MM/yyyy` of the first occurrence. */
  date: string;
  /** How many times it happened (counters already folded by the collector are summed). */
  count: number;
  /** Time of the last occurrence, `null` when it happened once. */
  last: { date: string; time: string } | null;
};

/**
 * Groups the repeated error lines of one session: same origin, same label and
 * same text (the collector's own `(×N)` suffix ignored). The group stays where
 * the first occurrence was. Other kinds, date marks and omission notes are
 * never grouped. Lines of different sessions are never mixed: call it once per
 * session.
 *
 * @param startDate `dd/MM/yyyy` of the session start
 */
export function groupSessionLines(
  lines: readonly string[],
  startDate: string,
  profile: AuditFormatProfile,
): GroupedEntry[] {
  const entries: GroupedEntry[] = [];
  const bySignature = new Map<string, GroupedEntry>();
  let date = startDate;
  let open: GroupedEntry | null = null;

  const signatureOf = (head: string): string | null => {
    const parsed = parseAuditLine(head, profile);
    if (parsed === null || parsed.kind === null) return null;
    return GROUPED_KINDS.has(parsed.kind)
      ? `${parsed.origin ?? ""}\u0000${parsed.label}\u0000`
      : null;
  };

  for (const line of lines) {
    const marked = dateOfMark(line);
    if (marked !== null || OMITTED_LINES.test(line)) {
      if (marked !== null) date = marked;
      entries.push({ lines: [line], date, count: 1, last: null });
      open = null;
      continue;
    }
    const parsed = parseAuditLine(line, profile);
    if (parsed === null) {
      // Continuation of the previous event line.
      if (open === null) {
        entries.push({ lines: [line], date, count: 1, last: null });
      } else {
        open.lines.push(line);
      }
      continue;
    }
    open = { lines: [line], date, count: 1, last: null };
    entries.push(open);
  }

  // Second pass: continuations are complete, so signatures can include them.
  const result: GroupedEntry[] = [];
  for (const entry of entries) {
    const head = entry.lines[0] as string;
    const base = signatureOf(head);
    if (base === null) {
      result.push(entry);
      continue;
    }
    const body = entry.lines.map((line, index) =>
      index === entry.lines.length - 1 ? line.replace(FOLDED_COUNT, "") : line,
    );
    const folded = FOLDED_COUNT.exec(entry.lines.at(-1) as string);
    const occurrences = folded ? Number(folded[1]) : 1;
    const parsedHead = parseAuditLine(head, profile);
    const signature = `${base}${(parsedHead?.text ?? "").replace(FOLDED_COUNT, "")}\u0000${body.slice(1).join("\n")}`;
    const seen = bySignature.get(signature);
    if (seen === undefined) {
      entry.count = occurrences;
      bySignature.set(signature, entry);
      result.push(entry);
      continue;
    }
    seen.count += occurrences;
    seen.last = { date: entry.date, time: parsedHead?.time ?? "" };
  }
  return result;
}

/** Prints a group as its first line plus ` ×N (até HH:MM:SS)`, or unchanged when it is a single event. */
export function renderGroupedEntry(entry: GroupedEntry): string[] {
  if (entry.last === null) return entry.lines;
  const out = [...entry.lines];
  const tail = out.length - 1;
  const day = entry.last.date === entry.date ? "" : `${entry.last.date} `;
  const when = entry.last.time === "" ? "" : ` (até ${day}${entry.last.time})`;
  out[tail] = `${(out[tail] as string).replace(FOLDED_COUNT, "")} ×${entry.count}${when}`;
  return out;
}

/** Applies `groupSessionLines` to every session of a record. */
export function groupAuditLog(log: AuditLog, profile: AuditFormatProfile): AuditLog {
  return {
    preamble: log.preamble,
    items: log.items.map((item) =>
      item.type === "omitted"
        ? item
        : {
            ...item,
            lines: groupSessionLines(item.lines, item.startedLabel.slice(0, 10), profile).flatMap(
              renderGroupedEntry,
            ),
          },
    ),
  };
}

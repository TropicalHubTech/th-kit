/**
 * The read cut as data, for scripts and agents. Stable: `AUDIT_JSON_VERSION`
 * changes only when a field is removed or changes meaning (new fields may be
 * added). Never holds a token.
 */
import type { AuditKind } from "../core/index.ts";
import { FOLDED_COUNT, groupSessionLines, type GroupedEntry } from "./group.ts";
import { dateOfMark, parseAuditLine, type AuditOrigin } from "./line.ts";
import { SERVER_SESSION_SUFFIX } from "./merge.ts";
import type { AuditLog } from "./model.ts";
import type { AuditFormatProfile } from "./profile.ts";

/** Version of the JSON shape; changes only when a field is removed or changes meaning. */
export const AUDIT_JSON_VERSION = 1;

/** One line of a session in the JSON cut. */
export type AuditJsonLine = {
  /** `dd/MM/yyyy`, in the profile time zone. */
  date: string;
  /** `HH:MM:SS`; `null` on a line with no clock (an omission note). */
  time: string | null;
  /** Set when the line came from a merged pair; else follows the session id. */
  origin: AuditOrigin;
  /** `null` when the label is not one of the profile. */
  kind: AuditKind | null;
  /** Label as printed; `null` on a line with no clock. */
  label: string | null;
  /** Event text, or the whole line when it has no clock. */
  text: string;
  /** Set only on a grouped line (see `groupRepeats`): how many identical lines it stands for. */
  count?: number;
  /** Set only on a grouped line: date and time of the last occurrence. */
  last?: { date: string; time: string };
};

/** A session in the JSON cut. */
export type AuditJsonSession = {
  type: "session";
  /** Session id (a `-srv` id is the server half). */
  id: string;
  /** `dd/MM/yyyy HH:mm:ss`. */
  startedAt: string;
  /** User id; empty when unknown. */
  userId: string;
  /** User name; empty when unknown. */
  userName: string;
  /** Environment label. */
  env: string;
  /** App version. */
  version: string;
  /** Screen size; empty when unknown. */
  screen: string;
  /** Order number of the last event received. */
  seq: number;
  /** Error counter of the session. */
  errors: number;
  /** Lines of the session, in order. */
  lines: AuditJsonLine[];
};

/** Marker for sessions cut for size. */
export type AuditJsonOmitted = {
  type: "omitted";
  /** Number of sessions omitted. */
  count: number;
  /** Label of the first omitted session start. */
  from: string;
  /** Label of the last omitted session start. */
  to: string;
};

/** The record as stable JSON data. */
export type AuditLogJson = {
  /** `AUDIT_JSON_VERSION`. */
  version: typeof AUDIT_JSON_VERSION;
  /** Time zone of the profile used to print the dates. */
  timeZone: string;
  /** Text found before the first session. */
  preamble: string[];
  /** Sessions and omission markers, in record order. */
  items: Array<AuditJsonSession | AuditJsonOmitted>;
};

/** Options of `buildAuditJson`. */
export type AuditJsonOptions = {
  /** Fold identical error lines of a session into one with `count` and `last`. Default: `false`. */
  groupRepeats?: boolean;
};

/** Turns a parsed record into stable JSON data for scripts and agents; never holds a token. */
export function buildAuditJson(
  log: AuditLog,
  profile: AuditFormatProfile,
  options: AuditJsonOptions = {},
): AuditLogJson {
  return {
    version: AUDIT_JSON_VERSION,
    timeZone: profile.timeZone,
    preamble: log.preamble,
    items: log.items.map((item) => {
      if (item.type === "omitted") {
        return {
          type: "omitted",
          count: item.count,
          from: item.fromLabel,
          to: item.toLabel,
        };
      }
      const sessionOrigin: AuditOrigin = item.id.endsWith(SERVER_SESSION_SUFFIX)
        ? "server"
        : "client";
      let date = item.startedLabel.slice(0, 10);
      const lines: AuditJsonLine[] = [];
      const entries: GroupedEntry[] = options.groupRepeats
        ? groupSessionLines(item.lines, date, profile)
        : item.lines.map((line) => ({
            lines: [line],
            date,
            count: 1,
            last: null,
          }));
      for (const entry of entries) {
        const first = lines.length;
        for (const line of entry.lines) {
          const marked = dateOfMark(line);
          if (marked !== null) {
            date = marked;
            continue;
          }
          const parsed = parseAuditLine(line, profile);
          lines.push(
            parsed === null
              ? {
                  date,
                  time: null,
                  origin: sessionOrigin,
                  kind: null,
                  label: null,
                  text: line,
                }
              : {
                  date,
                  time: parsed.time,
                  origin: parsed.origin ?? sessionOrigin,
                  kind: parsed.kind,
                  label: parsed.label,
                  text: parsed.text,
                },
          );
        }
        const head = lines[first];
        if (head !== undefined && entry.last !== null) {
          head.count = entry.count;
          head.last = entry.last;
          // The count already sums the collector's own `(×N)`; the text must not carry it twice.
          const tail = lines.at(-1);
          if (tail !== undefined) tail.text = tail.text.replace(FOLDED_COUNT, "");
        }
      }
      return {
        type: "session",
        id: item.id,
        startedAt: item.startedLabel,
        userId: item.userId,
        userName: item.userName,
        env: item.env,
        version: item.version,
        screen: item.screen,
        seq: item.seq,
        errors: item.errors,
        lines,
      };
    }),
  };
}

/** The record as a model, and the text it is rendered to and parsed from. */
import type { AuditFormatProfile } from "./profile.ts";
import { cleanAuditText } from "./text.ts";

/** One session of the record: its header fields and its printed lines. */
export type AuditSession = {
  type: "session";
  /** Session id as printed in the header. */
  id: string;
  /** Start label, `dd/MM/yyyy HH:mm:ss`. */
  startedLabel: string;
  /** User id; empty when unknown. */
  userId: string;
  /** User name; empty when unknown. */
  userName: string;
  /** Environment label of the header. */
  env: string;
  /** App version of the header. */
  version: string;
  /** Screen size of the header; empty when unknown. */
  screen: string;
  /** Order number of the last event received from the session. */
  seq: number;
  /** Number of error events in the session. */
  errors: number;
  /** Printed event lines (continuations, date marks and omission notes included). */
  lines: string[];
};

/** Marker of sessions cut for size. */
export type AuditOmitted = {
  type: "omitted";
  /** Number of sessions omitted. */
  count: number;
  /** Start label of the first omitted session. */
  fromLabel: string;
  /** Start label of the last omitted session. */
  toLabel: string;
};

/** The record as a model: free text before the sessions, then sessions and omission markers. */
export type AuditLog = {
  /** Text found before the first session; capped, kept so nothing is lost. */
  preamble: string[];
  /** Sessions and omission markers, in record order. */
  items: Array<AuditSession | AuditOmitted>;
};

/** Text that is not ours stays, but capped. */
const MAX_PREAMBLE_LINES = 20;
const MAX_PREAMBLE_LINE_CHARACTERS = 500;

export const OMITTED_LINES_MARK = "⋯";

const OMITTED_HEADER =
  /^## ⋯ (\d+) (?:sessão omitida|sessões omitidas) por limite de tamanho \((.*) a (.*)\)$/;
export const OMITTED_LINES = /^⋯ (\d+) (?:evento omitido|eventos omitidos)$/;
export const DATE_MARK = /^--- (\d{2}\/\d{2}\/\d{4})$/;
export const EVENT_LINE = /^\d{2}:\d{2}:\d{2} (\S+)\s/;

type Patterns = { sessionHeader: RegExp; titleLine: RegExp };

const patternsByProfile = new WeakMap<AuditFormatProfile, Patterns>();

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
}

/** The header regexes are built from the words of the profile. */
function patternsOf(profile: AuditFormatProfile): Patterns {
  let patterns = patternsByProfile.get(profile);
  if (!patterns) {
    const { user, events, errors } = profile.headerWords;
    patterns = {
      sessionHeader: new RegExp(
        `^## (\\S+) · (\\d{2}/\\d{2}/\\d{4} \\d{2}:\\d{2}:\\d{2}) · ${escapeRegExp(user)} (\\S*?)(?: \\((.*?)\\))? · (.*?) · v(\\S*) · (\\S*) · (?:${escapeRegExp(events)}|seq) (\\d+) · ${escapeRegExp(errors)} (\\d+)$`,
      ),
      titleLine: new RegExp(`^${escapeRegExp(profile.title)} \\(formato \\d+\\)$`),
    };
    patternsByProfile.set(profile, patterns);
  }
  return patterns;
}

/** Renders the one-line header of a session, using the words of the profile. */
export function renderSessionHeader(session: AuditSession, profile: AuditFormatProfile): string {
  const { user, events, errors } = profile.headerWords;
  const name = session.userName ? ` (${session.userName})` : "";
  return `## ${session.id} · ${session.startedLabel} · ${user} ${session.userId || "-"}${name} · ${session.env} · v${session.version} · ${session.screen || "-"} · ${events} ${session.seq} · ${errors} ${session.errors}`;
}

function renderOmittedHeader(item: AuditOmitted): string {
  const label = item.count === 1 ? "sessão omitida" : "sessões omitidas";
  return `## ${OMITTED_LINES_MARK} ${item.count} ${label} por limite de tamanho (${item.fromLabel} a ${item.toLabel})`;
}

/** Returns a record with no preamble and no sessions. */
export function emptyAuditLog(): AuditLog {
  return { preamble: [], items: [] };
}

/** Renders a record model as the text stored in the property. */
export function renderAuditLog(log: AuditLog, profile: AuditFormatProfile): string {
  const out = [`${profile.title} (formato 2)`];
  for (const line of log.preamble) out.push(line);
  for (const item of log.items) {
    out.push("");
    if (item.type === "omitted") {
      out.push(renderOmittedHeader(item));
      continue;
    }
    out.push(renderSessionHeader(item, profile));
    for (const line of item.lines) out.push(line);
  }
  return out.join("\n");
}

/** Parses the stored text into a record model. Tolerant: what is not ours becomes `preamble`, it is not lost. */
export function parseAuditLog(text: unknown, profile: AuditFormatProfile): AuditLog {
  const { sessionHeader, titleLine } = patternsOf(profile);
  const log = emptyAuditLog();
  let current: AuditSession | null = null;
  let seenTitle = false;
  // The destination returns `\r\n` when someone edits the field in its interface.
  for (const line of String(text ?? "").split(/\r?\n/)) {
    const header = sessionHeader.exec(line);
    if (header) {
      current = {
        type: "session",
        id: header[1] ?? "",
        startedLabel: header[2] ?? "",
        userId: header[3] === "-" ? "" : (header[3] ?? ""),
        userName: header[4] ?? "",
        env: header[5] ?? "",
        version: header[6] ?? "",
        screen: header[7] === "-" ? "" : (header[7] ?? ""),
        seq: Number(header[8]),
        errors: Number(header[9]),
        lines: [],
      };
      log.items.push(current);
      continue;
    }
    const omitted = OMITTED_HEADER.exec(line);
    if (omitted) {
      current = null;
      log.items.push({
        type: "omitted",
        count: Number(omitted[1]),
        fromLabel: omitted[2] ?? "",
        toLabel: omitted[3] ?? "",
      });
      continue;
    }
    if (current) {
      // The blank line between blocks belongs to the format, not to an event.
      if (line !== "") current.lines.push(line);
      continue;
    }
    if (!seenTitle && titleLine.test(line)) {
      seenTitle = true;
      continue;
    }
    if (line !== "" && log.preamble.length < MAX_PREAMBLE_LINES) {
      log.preamble.push(cleanAuditText(line, profile, MAX_PREAMBLE_LINE_CHARACTERS));
    }
  }
  return log;
}

export function sessionsOf(log: AuditLog): AuditSession[] {
  return log.items.filter((item): item is AuditSession => item.type === "session");
}

export function omittedLinesIn(line: string): number | null {
  const match = OMITTED_LINES.exec(line);
  return match ? Number(match[1]) : null;
}

/** How many events `lines` stands for, counting the omissions already recorded. */
export function eventCount(lines: readonly string[]): number {
  let total = 0;
  for (const line of lines) total += omittedLinesIn(line) ?? 1;
  return total;
}

export function omittedLine(count: number): string {
  return `${OMITTED_LINES_MARK} ${count} ${count === 1 ? "evento omitido" : "eventos omitidos"}`;
}

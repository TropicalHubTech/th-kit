/**
 * Pruning: when the record does not fit even compressed, it shrinks always in
 * the same order, from what matters least to what matters most. First session,
 * the two most recent and the session that just received the batch are the last
 * to go.
 */
import { encodeAuditValue } from "./codec.ts";
import {
  DATE_MARK,
  EVENT_LINE,
  eventCount,
  omittedLine,
  omittedLinesIn,
  renderAuditLog,
  sessionsOf,
  type AuditLog,
  type AuditOmitted,
  type AuditSession,
} from "./model.ts";
import type { AuditFormatProfile } from "./profile.ts";

/** Errors kept per session when it shrinks: the first and the last ones. */
const MAX_KEPT_ERRORS = 10;

/** How much of a session `shrinkAuditLines` keeps. */
export type ShrinkShape = {
  /** Lines kept from the start. */
  head: number;
  /** Lines kept from the end. */
  tail: number;
  /** Lines kept before and after each kept error. */
  context: number;
  /** Errors kept (first and last ones). Default: 10. */
  maxErrors?: number;
};

/** Options of `pruneAuditLog`. */
export type PruneOptions = {
  /** Session that just received the batch: it does not go before the others. Default: none. */
  protectedSessionId?: string | undefined;
};

function labelOf(line: string): string | undefined {
  return EVENT_LINE.exec(line)?.[1];
}

function isHealthLine(line: string, profile: AuditFormatProfile): boolean {
  return labelOf(line) === profile.labels.health;
}

/** Replaces the health lines of a session by the omission marker; the rest stays. */
function dropHealthLines(lines: string[], profile: AuditFormatProfile): string[] {
  if (!lines.some((line) => isHealthLine(line, profile))) return lines;
  const out: string[] = [];
  let gap = 0;
  for (const line of lines) {
    if (isHealthLine(line, profile)) gap += 1;
    else {
      if (gap > 0) out.push(omittedLine(gap));
      gap = 0;
      out.push(line);
    }
  }
  if (gap > 0) out.push(omittedLine(gap));
  return mergeOmittedLines(out);
}

function isErrorLine(line: string, profile: AuditFormatProfile): boolean {
  return EVENT_LINE.exec(line)?.[1] === profile.labels.error;
}

/** Joins neighbouring omission markers and adds up the counters. */
function mergeOmittedLines(lines: string[]): string[] {
  const out: string[] = [];
  for (const line of lines) {
    const count = omittedLinesIn(line);
    const last = out[out.length - 1];
    const previousCount = last === undefined ? null : omittedLinesIn(last);
    if (count !== null && previousCount !== null) {
      out[out.length - 1] = omittedLine(previousCount + count);
    } else {
      out.push(line);
    }
  }
  return out;
}

/**
 * Shrinks the lines of one session. Keeps the first `head` and the last `tail` lines and `context` lines around
 * the errors; the rest becomes "⋯ N eventos omitidos". Of the errors only the
 * first and the last `maxErrors` stay: a flood of errors cannot stop the record
 * from shrinking.
 */
export function shrinkAuditLines(
  lines: string[],
  { head, tail, context, maxErrors = MAX_KEPT_ERRORS }: ShrinkShape,
  profile: AuditFormatProfile,
): string[] {
  if (lines.length <= head + tail + 1) return lines;
  const keep = new Set<number>();
  for (let index = 0; index < Math.min(head, lines.length); index += 1) {
    keep.add(index);
  }
  for (let index = Math.max(0, lines.length - tail); index < lines.length; index += 1) {
    keep.add(index);
  }
  const errorIndexes: number[] = [];
  // The device profile and the benchmark are the context of the whole session: one of each stays.
  const firstDevice = lines.findIndex((line) => labelOf(line) === profile.labels.device);
  const lastBench = lines.findLastIndex((line) => labelOf(line) === profile.labels.bench);
  if (firstDevice >= 0) keep.add(firstDevice);
  if (lastBench >= 0) keep.add(lastBench);
  lines.forEach((line, index) => {
    // The date mark stays: without it a line after midnight loses its day.
    if (DATE_MARK.test(line)) keep.add(index);
    if (isErrorLine(line, profile)) errorIndexes.push(index);
  });
  const half = Math.ceil(maxErrors / 2);
  const keptErrors =
    errorIndexes.length <= maxErrors
      ? errorIndexes
      : [...errorIndexes.slice(0, half), ...errorIndexes.slice(errorIndexes.length - half)];
  for (const index of keptErrors) {
    for (
      let near = Math.max(0, index - context);
      near <= Math.min(lines.length - 1, index + context);
      near += 1
    ) {
      keep.add(near);
    }
  }
  const out: string[] = [];
  let gap: string[] = [];
  const flush = (): void => {
    if (gap.length === 0) return;
    out.push(omittedLine(eventCount(gap)));
    gap = [];
  };
  lines.forEach((line, index) => {
    if (keep.has(index)) {
      flush();
      out.push(line);
    } else {
      gap.push(line);
    }
  });
  flush();
  return mergeOmittedLines(out);
}

function fits(log: AuditLog, budget: number, profile: AuditFormatProfile): boolean {
  return encodeAuditValue(renderAuditLog(log, profile), profile, budget).fits;
}

function clone(log: AuditLog): AuditLog {
  return {
    preamble: [...log.preamble],
    items: log.items.map((item) =>
      item.type === "session" ? { ...item, lines: [...item.lines] } : { ...item },
    ),
  };
}

function shrinkSessions(
  log: AuditLog,
  selector: (session: AuditSession) => boolean,
  shape: ShrinkShape,
  profile: AuditFormatProfile,
): void {
  for (const session of sessionsOf(log)) {
    if (selector(session)) {
      session.lines = shrinkAuditLines(session.lines, shape, profile);
    }
  }
}

/** `dd/MM/yyyy HH:mm:ss` to a key that sorts as text. */
function labelKey(label: string): string {
  return `${label.slice(6, 10)}${label.slice(3, 5)}${label.slice(0, 2)}${label.slice(11)}`;
}

/**
 * Replaces the chosen sessions with one block of "N sessões omitidas". The
 * block is born right after the first session (or at the start, if it also
 * went) and never moves afterwards.
 */
function dropSessions(log: AuditLog, ids: Set<string>): void {
  if (ids.size === 0) return;
  const sessions = sessionsOf(log);
  const doomed = sessions.filter((session) => ids.has(session.id));
  if (doomed.length === 0) return;
  const first = sessions[0];
  const firstWasDropped = first !== undefined && ids.has(first.id);
  const labels = doomed.map((session) => session.startedLabel);
  const existing = log.items.find((item): item is AuditOmitted => item.type === "omitted");
  if (existing) labels.push(existing.fromLabel, existing.toLabel);
  labels.sort((a, b) => labelKey(a).localeCompare(labelKey(b)));
  const marker: AuditOmitted = existing ?? {
    type: "omitted",
    count: 0,
    fromLabel: "",
    toLabel: "",
  };
  marker.count += doomed.length;
  marker.fromLabel = labels[0] ?? "";
  marker.toLabel = labels[labels.length - 1] ?? "";
  log.items = log.items.filter((item) => item.type !== "session" || !ids.has(item.id));
  if (existing) return;
  const firstIndex = firstWasDropped ? -1 : log.items.findIndex((item) => item.type === "session");
  log.items.splice(firstIndex + 1, 0, marker);
}

/**
 * Among the candidates (from what matters least to what matters most), drops
 * the smallest number, from the first, that makes the record fit. Binary
 * search: each attempt compresses the whole text.
 */
function dropUntilFits(
  log: AuditLog,
  candidates: AuditSession[],
  budget: number,
  profile: AuditFormatProfile,
): void {
  if (candidates.length === 0) return;
  const attempt = (count: number): boolean => {
    const copy = clone(log);
    dropSessions(copy, new Set(candidates.slice(0, count).map((session) => session.id)));
    return fits(copy, budget, profile);
  };
  let low = 1;
  let high = candidates.length;
  if (!attempt(high)) {
    dropSessions(log, new Set(candidates.map((session) => session.id)));
    return;
  }
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (attempt(mid)) high = mid;
    else low = mid + 1;
  }
  dropSessions(log, new Set(candidates.slice(0, low).map((session) => session.id)));
}

const SHRINK_LADDER: readonly ShrinkShape[] = [
  { head: 20, tail: 40, context: 15, maxErrors: 10 },
  { head: 6, tail: 14, context: 6, maxErrors: 6 },
  { head: 3, tail: 6, context: 3, maxErrors: 4 },
  { head: 2, tail: 3, context: 1, maxErrors: 2 },
  { head: 1, tail: 1, context: 0, maxErrors: 1 },
];

/** The most recent ones are the ones someone opens first when investigating. */
const RECENT_SESSIONS_PROTECTED = 2;

/**
 * Prunes a record model until it fits `budget` (default `profile.storedBudget`).
 * Prunes until it fits. Each step only runs if the previous one was not
 * enough, and the order is the order of importance: what helps to find a defect
 * is the last to go.
 */
export function pruneAuditLog(
  input: AuditLog,
  profile: AuditFormatProfile,
  budget: number = profile.storedBudget,
  options: PruneOptions = {},
): { log: AuditLog; pruned: boolean } {
  if (fits(input, budget, profile)) return { log: input, pruned: false };
  const log = clone(input);
  const done = (): boolean => fits(log, budget, profile);
  const result = (): { log: AuditLog; pruned: boolean } => ({
    log,
    pruned: true,
  });

  const sessions = (): AuditSession[] => sessionsOf(log);
  const isFirst = (session: AuditSession): boolean => sessions()[0] === session;
  const isRecent = (session: AuditSession): boolean => {
    const all = sessions();
    return all.indexOf(session) >= all.length - RECENT_SESSIONS_PROTECTED;
  };
  const isClean = (session: AuditSession): boolean => session.errors === 0;
  const middle = (session: AuditSession): boolean =>
    !isFirst(session) && !isRecent(session) && session.id !== options.protectedSessionId;

  // 0. Health lines of clean sessions (not the one that just received the batch):
  //    the first thing to go; the device profile, the benchmark and errors stay.
  for (const session of sessions()) {
    if (isClean(session) && session.id !== options.protectedSessionId) {
      session.lines = dropHealthLines(session.lines, profile);
    }
  }
  if (done()) return result();
  // 1. Clean middle sessions, from the oldest to the newest. When dropping all
  //    of them is still not enough, none is left to shrink, so there is no
  //    separate step for their events.
  dropUntilFits(
    log,
    sessions().filter((s) => middle(s) && isClean(s)),
    budget,
    profile,
  );
  if (done()) return result();
  // 2. Events of the middle sessions with errors, keeping the stretch of a few errors.
  shrinkSessions(log, middle, { head: 8, tail: 12, context: 12 }, profile);
  if (done()) return result();
  // 3. Middle sessions with errors, from the oldest to the newest.
  dropUntilFits(log, sessions().filter(middle), budget, profile);
  if (done()) return result();
  // 4. All shrink in steps: a whole session only goes when not even the
  //    smallest step fits.
  for (const shape of SHRINK_LADDER) {
    shrinkSessions(log, () => true, shape, profile);
    if (done()) return result();
  }
  // 5. Only the current session survives, smaller each time (its tail, errors
  //    included: here what matters is to fit).
  const current = sessions().find((s) => s.id === options.protectedSessionId) ?? sessions().at(-1);
  dropSessions(
    log,
    new Set(
      sessions()
        .filter((s) => s !== current)
        .map((s) => s.id),
    ),
  );
  log.preamble = log.preamble.slice(0, 3);
  for (const size of [60, 30, 15, 8, 4, 2, 1, 0]) {
    if (done()) return result();
    if (current) {
      current.lines = shrinkAuditLines(
        current.lines,
        { head: 0, tail: size, context: 0, maxErrors: 0 },
        profile,
      );
    }
  }
  if (done()) return result();
  // Last resort: never hand back something the destination would refuse.
  log.items = log.items.filter((item) => item.type === "omitted");
  log.preamble = [];
  return result();
}

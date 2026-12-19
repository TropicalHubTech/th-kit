/** The record boiled down to the numbers someone asks first when investigating. */
import { dateOfMark, parseAuditLine } from "./line.ts";
import { SERVER_SESSION_SUFFIX } from "./merge.ts";
import { omittedLinesIn, type AuditLog, type AuditSession } from "./model.ts";
import type { AuditFormatProfile } from "./profile.ts";

/** Default threshold, in ms, from which a request counts as slow. */
export const DEFAULT_SLOW_MS = 2_000;

/** Options of `summarizeAuditLog`. */
export type AuditSummaryOptions = {
  /** Requests at or above this many ms count as slow. Default: 2000. */
  slowMs?: number;
  /** One logical session (`<id>`, or `<id>-srv`, which means the same pair). Default: all sessions. */
  sessionId?: string;
};

/** A request at or above the slow threshold, as read from the record. */
export type AuditSlowRequest = {
  /** Id of the session that holds the line. */
  sessionId: string;
  /** `dd/MM/yyyy`. */
  date: string;
  /** `HH:MM:SS`. */
  time: string;
  /** HTTP method. */
  method: string;
  /** Request path as printed in the record. */
  path: string;
  /** Status as printed in the record (a number or a word such as a network error). */
  status: string;
  /** Duration in ms. */
  ms: number;
};

/** A route that failed, with how often and with which statuses. */
export type AuditRouteFailure = {
  /** `METHOD /path`. */
  route: string;
  /** Number of failed requests on the route. */
  count: number;
  /** Distinct statuses seen, sorted. */
  statuses: string[];
};

/** Numbers of one logical session (a client session and its `-srv` pair count once). */
export type AuditSessionSummary = {
  /** Session id, without the `-srv` suffix. */
  id: string;
  /** Start label of the session, `dd/MM/yyyy HH:mm:ss`. */
  startedAt: string;
  /** User id from the header; empty when unknown. */
  userId: string;
  /** User name from the header; empty when unknown. */
  userName: string;
  /** Environment label from the header. */
  env: string;
  /** App version from the header. */
  version: string;
  /** Screen size from the header; empty when unknown. */
  screen: string;
  /** Error counter of the session headers. */
  errors: number;
  /** Number of warning lines. */
  warnings: number;
  /** Events the record knows never arrived. */
  lostEvents: number;
  /** Seconds from the first to the last event. */
  durationSeconds: number;
  /** The pair `<id>-srv` is part of this session. */
  hasServerLines: boolean;
};

/** The record boiled down to totals, slow requests, failing routes and per-session numbers. */
export type AuditSummary = {
  /** Number of logical sessions counted. */
  sessions: number;
  /** Sum of each session, first to last event. */
  durationSeconds: number;
  /** Sum of the error counters of the session headers. */
  errors: number;
  /** Number of warning lines. */
  warnings: number;
  /** Events the record knows never arrived ("N eventos não chegaram"). */
  lostEvents: number;
  /** Events cut for size (`⋯ N eventos omitidos`). */
  omittedEvents: number;
  /** Whole sessions cut for size; counted only when no `sessionId` filter is set. */
  omittedSessions: number;
  /** Requests at or above the threshold, slowest first. */
  slowRequests: AuditSlowRequest[];
  /** Failing routes, most failures first. */
  failuresByRoute: AuditRouteFailure[];
  /** One entry per logical session. */
  perSession: AuditSessionSummary[];
};

const REQUEST = /^([A-Z]+) (\S+) → (\S+).*?\((\d+) ms\)/;
const LOST = /^(\d+) (?:evento não chegou|eventos não chegaram)/;

function toSeconds(date: string, time: string): number {
  const [day = 0, month = 0, year = 0] = date.split("/").map(Number);
  const [hours = 0, minutes = 0, seconds = 0] = time.split(":").map(Number);
  return Date.UTC(year, month - 1, day, hours, minutes, seconds) / 1000;
}

const baseId = (id: string): string =>
  id.endsWith(SERVER_SESSION_SUFFIX) ? id.slice(0, -SERVER_SESSION_SUFFIX.length) : id;

/** Summarizes a parsed record: totals, slow requests, failing routes and per-session numbers. */
export function summarizeAuditLog(
  log: AuditLog,
  profile: AuditFormatProfile,
  options: AuditSummaryOptions = {},
): AuditSummary {
  const slowMs = options.slowMs ?? DEFAULT_SLOW_MS;
  const wanted = options.sessionId === undefined ? null : baseId(options.sessionId);
  const groups = new Map<string, AuditSession[]>();
  let omittedSessions = 0;
  for (const item of log.items) {
    if (item.type === "omitted") {
      if (wanted === null) omittedSessions += item.count;
      continue;
    }
    const id = baseId(item.id);
    if (wanted !== null && id !== wanted) continue;
    groups.set(id, [...(groups.get(id) ?? []), item]);
  }

  const slowRequests: AuditSlowRequest[] = [];
  const failures = new Map<string, { count: number; statuses: Set<string> }>();
  const perSession: AuditSessionSummary[] = [];
  let warnings = 0;
  let lostEvents = 0;
  let omittedEvents = 0;

  for (const [id, members] of groups) {
    let first = Infinity;
    let latest = -Infinity;
    let sessionWarnings = 0;
    let sessionLost = 0;
    let sessionErrors = 0;
    for (const session of members) {
      sessionErrors += session.errors;
      let date = session.startedLabel.slice(0, 10);
      for (const line of session.lines) {
        const marked = dateOfMark(line);
        if (marked !== null) {
          date = marked;
          continue;
        }
        const omitted = omittedLinesIn(line);
        if (omitted !== null) {
          omittedEvents += omitted;
          continue;
        }
        const parsed = parseAuditLine(line, profile);
        if (parsed === null) continue;
        // Telemetry lines are not user or server events: they do not move the clock.
        if (parsed.kind === "device" || parsed.kind === "bench" || parsed.kind === "health") {
          continue;
        }
        const at = toSeconds(date, parsed.time);
        first = Math.min(first, at);
        latest = Math.max(latest, at);
        if (parsed.kind === "warn") {
          sessionWarnings += 1;
          const lost = LOST.exec(parsed.text);
          if (lost) sessionLost += Number(lost[1]);
        }
        if (parsed.kind !== "api" && parsed.kind !== "error") continue;
        const request = REQUEST.exec(parsed.text);
        if (request === null) continue;
        const [, method = "", path = "", status = "", ms = "0"] = request;
        if (Number(ms) >= slowMs) {
          slowRequests.push({
            sessionId: session.id,
            date,
            time: parsed.time,
            method,
            path,
            status,
            ms: Number(ms),
          });
        }
        if (parsed.kind === "error") {
          const route = `${method} ${path}`;
          const entry = failures.get(route) ?? {
            count: 0,
            statuses: new Set<string>(),
          };
          entry.count += 1;
          entry.statuses.add(status);
          failures.set(route, entry);
        }
      }
    }
    const head = members[0] as AuditSession;
    warnings += sessionWarnings;
    lostEvents += sessionLost;
    perSession.push({
      id,
      startedAt: head.startedLabel,
      userId: head.userId,
      userName: head.userName,
      env: head.env,
      version: head.version,
      screen: head.screen,
      errors: sessionErrors,
      warnings: sessionWarnings,
      lostEvents: sessionLost,
      durationSeconds: latest >= first ? latest - first : 0,
      hasServerLines: members.some((member) => member.id.endsWith(SERVER_SESSION_SUFFIX)),
    });
  }

  return {
    sessions: perSession.length,
    durationSeconds: perSession.reduce((sum, item) => sum + item.durationSeconds, 0),
    errors: perSession.reduce((sum, item) => sum + item.errors, 0),
    warnings,
    lostEvents,
    omittedEvents,
    omittedSessions,
    slowRequests: slowRequests.sort((a, b) => b.ms - a.ms),
    failuresByRoute: [...failures]
      .map(([route, entry]) => ({
        route,
        count: entry.count,
        statuses: [...entry.statuses].sort(),
      }))
      .sort((a, b) => b.count - a.count || a.route.localeCompare(b.route)),
    perSession,
  };
}

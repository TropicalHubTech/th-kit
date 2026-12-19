/**
 * Device telemetry as the CLI uses it: sessions of a record with the user who
 * declared them and an absolute time for each minute window, filtered by a
 * period. Pure: no network, no clock.
 */
import type { AuditFormatProfile } from "../hubspot/index.ts";
import { decodeAuditValue, parseAuditLog, readSessionTelemetry } from "../hubspot/index.ts";
import type { BenchResult, DeviceProfile, HealthSummary, LoadSummary } from "../core/index.ts";

type AuditSession = Extract<ReturnType<typeof parseAuditLog>["items"][number], { type: "session" }>;

/** A minute window with the moment it started (epoch ms). */
export type TimedWindow = { at: number; summary: HealthSummary };

/** One session of a record, ready for the analyses. */
export type DeviceSession = {
  /** Who the session declared: the user id, else the label it carried, else the object. */
  user: string;
  objectId: string;
  sessionId: string;
  /** Session start, epoch ms; `undefined` when the label cannot be read. */
  startMs: number | undefined;
  version: string;
  device?: DeviceProfile;
  bench?: BenchResult;
  benchRuns: BenchResult[];
  /** Initial page load of the session, when the collector wrote it. */
  load?: LoadSummary;
  windows: TimedWindow[];
};

/** A half-open period `[fromMs, toMs)`. */
export type Period = { fromMs: number; toMs: number };

const LABEL = /^(\d\d)\/(\d\d)\/(\d{4}) (\d\d):(\d\d):(\d\d)$/;

const formatters = new Map<string, Intl.DateTimeFormat>();

function offsetAt(ms: number, timeZone: string): number {
  let format = formatters.get(timeZone);
  if (!format) {
    format = new Intl.DateTimeFormat("en-US", {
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
  const part: Record<string, number> = {};
  for (const item of format.formatToParts(ms)) {
    if (item.type !== "literal") part[item.type] = Number(item.value);
  }
  const asUtc = Date.UTC(
    part["year"] ?? 0,
    (part["month"] ?? 1) - 1,
    part["day"] ?? 1,
    part["hour"] ?? 0,
    part["minute"] ?? 0,
    part["second"] ?? 0,
  );
  return asUtc - Math.floor(ms / 1000) * 1000;
}

/** Epoch ms of a `dd/MM/yyyy HH:mm:ss` label printed in `timeZone`; `undefined` when it does not read. */
export function labelToEpoch(label: string, timeZone: string): number | undefined {
  const match = LABEL.exec(label);
  if (!match) return undefined;
  const [, day, month, year, hour, minute, second] = match.map(Number) as [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  const wall = Date.UTC(year, month - 1, day, hour, minute, second);
  let guess = wall - offsetAt(wall, timeZone);
  guess = wall - offsetAt(guess, timeZone);
  return guess;
}

/** Start of the day `AAAA-MM-DD` in `timeZone`, epoch ms; `undefined` when the date is not real. */
export function dayStartMs(date: string, timeZone: string): number | undefined {
  const match = /^(\d{4})-(\d\d)-(\d\d)$/.exec(date);
  if (!match) return undefined;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])] as [
    number,
    number,
    number,
  ];
  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return undefined;
  }
  const pad = (value: number): string => String(value).padStart(2, "0");
  return labelToEpoch(`${pad(day)}/${pad(month)}/${year} 00:00:00`, timeZone);
}

/** The period from the start of `from` to the end of `to` (both days included), in `timeZone`. */
export function periodOfDays(
  from: string,
  to: string,
  timeZone: string,
): Period | { error: string } {
  const fromMs = dayStartMs(from, timeZone);
  if (fromMs === undefined) {
    return { error: "--from pede uma data real no formato AAAA-MM-DD." };
  }
  const lastDay = dayStartMs(to, timeZone);
  if (lastDay === undefined) {
    return { error: "--to pede uma data real no formato AAAA-MM-DD." };
  }
  const next = new Date(Date.parse(`${to}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
  const toMs = dayStartMs(next, timeZone) as number;
  if (lastDay < fromMs) return { error: "--to não pode ser antes de --from." };
  return { fromMs, toMs };
}

const inPeriod = (at: number, period: Period | undefined): boolean =>
  period === undefined || (at >= period.fromMs && at < period.toMs);

/**
 * Sessions with telemetry of one record. With a `period`, only the windows
 * inside it stay, and a session stays when it started in the period or has a
 * window in it.
 */
export function deviceSessionsOf(
  objectId: string,
  text: string,
  profile: AuditFormatProfile,
  period?: Period,
): DeviceSession[] {
  const decoded = decodeAuditValue(text, profile);
  if (decoded === null) return [];
  const headers = new Map<string, AuditSession>();
  for (const header of parseAuditLog(decoded, profile).items) {
    if (header.type !== "session") continue;
    headers.set(`${header.id}|${header.startedLabel}`, header);
  }
  const out: DeviceSession[] = [];
  for (const telemetry of readSessionTelemetry(decoded, profile)) {
    const header = headers.get(`${telemetry.sessionId}|${telemetry.startedAt}`);
    const startMs = labelToEpoch(telemetry.startedAt, profile.timeZone);
    const windows: TimedWindow[] = telemetry.health
      .map((summary) => ({
        at: (startMs ?? 0) + (summary.t0 ?? 0) * 1000,
        summary: {
          ...summary,
          appV: summary.appV ?? telemetry.version,
        } as HealthSummary,
      }))
      .filter((window) => startMs !== undefined && inPeriod(window.at, period));
    const started = startMs !== undefined && inPeriod(startMs, period);
    if (period !== undefined && !started && windows.length === 0) continue;
    const user = header?.userId || header?.userName || `objeto ${objectId}`;
    out.push({
      user,
      objectId,
      sessionId: telemetry.sessionId,
      startMs,
      version: telemetry.version,
      ...(telemetry.device ? { device: telemetry.device } : {}),
      ...(telemetry.bench ? { bench: telemetry.bench } : {}),
      benchRuns: telemetry.benchRuns,
      ...(telemetry.load ? { load: telemetry.load } : {}),
      windows,
    });
  }
  return out;
}

/** Sessions grouped by user, each group in time order; users in order of first appearance. */
export function groupByUser(sessions: readonly DeviceSession[]): Map<string, DeviceSession[]> {
  const groups = new Map<string, DeviceSession[]>();
  for (const session of sessions) {
    groups.set(session.user, [...(groups.get(session.user) ?? []), session]);
  }
  for (const group of groups.values()) {
    group.sort((a, b) => (a.startMs ?? 0) - (b.startMs ?? 0));
  }
  return groups;
}

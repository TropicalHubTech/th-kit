/** Reading: the cut of the record for whoever is investigating. */
import { decodeAuditValue } from "./codec.ts";
import { groupAuditLog } from "./group.ts";
import { SERVER_SESSION_SUFFIX, mergeSiblingSessions } from "./merge.ts";
import { parseAuditLog, renderAuditLog, sessionsOf, type AuditLog } from "./model.ts";
import type { AuditFormatProfile } from "./profile.ts";

/** Filter of the read cut; unset members keep everything. */
export type ReadFilter = {
  /** Keep only sessions with at least one error. Default: `false`. */
  errorsOnly?: boolean;
  /** Keep only the N most recent sessions. Default: all. */
  last?: number;
  /** Keep only this session (and its `-srv` pair when merged). Default: all. */
  sessionId?: string;
  /** Weave `<id>` and `<id>-srv` into one timeline. Default: `false`. */
  mergeSiblings?: boolean;
  /**
   * Fold identical error lines of a session into one with `×N` and the last
   * time. Applies to `readAuditLog` (text) only; for JSON pass the same option
   * to `buildAuditJson`. Default: `false`.
   */
  groupRepeats?: boolean;
};

/**
 * Decodes a stored value and returns the record model cut by the filter.
 *
 * @param rawValue value of the property (plain or gzip)
 * @returns `null` when the compressed value is corrupt
 */
export function selectAuditLog(
  rawValue: unknown,
  profile: AuditFormatProfile,
  filter: ReadFilter = {},
): AuditLog | null {
  const decoded = decodeAuditValue(rawValue, profile);
  if (decoded === null) return null;
  let log = parseAuditLog(decoded, profile);
  if (filter.mergeSiblings) log = mergeSiblingSessions(log);
  let sessions = sessionsOf(log);
  if (filter.sessionId) {
    // Merged, the server half has no session of its own: asking for it gives the pair.
    const wanted =
      filter.mergeSiblings && filter.sessionId.endsWith(SERVER_SESSION_SUFFIX)
        ? filter.sessionId.slice(0, -SERVER_SESSION_SUFFIX.length)
        : filter.sessionId;
    sessions = sessions.filter(
      (session) => session.id === wanted || session.id === filter.sessionId,
    );
  }
  if (filter.errorsOnly) {
    sessions = sessions.filter((session) => session.errors > 0);
  }
  if (filter.last !== undefined && Number.isInteger(filter.last) && filter.last > 0) {
    sessions = sessions.slice(-filter.last);
  }
  const keep = new Set(sessions);
  const filtered =
    filter.errorsOnly || filter.last || filter.sessionId
      ? log.items.filter((item) => item.type === "session" && keep.has(item))
      : log.items;
  return { preamble: log.preamble, items: filtered };
}

/**
 * Decodes a stored value and renders the cut by the filter (only the sessions
 * with an error, the N most recent ones or one session) as text ready to read.
 *
 * @returns `null` when the compressed value is corrupt
 */
export function readAuditLog(
  rawValue: unknown,
  profile: AuditFormatProfile,
  filter: ReadFilter = {},
): string | null {
  const log = selectAuditLog(rawValue, profile, filter);
  if (log === null) return null;
  return renderAuditLog(filter.groupRepeats ? groupAuditLog(log, profile) : log, profile);
}

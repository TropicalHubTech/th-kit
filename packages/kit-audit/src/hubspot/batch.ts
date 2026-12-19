/** Validation of the batch the screen (or the server) sends. */
import { AUDIT_SCHEMA_VERSION, type AuditEvent } from "../core/index.ts";
import type { AuditFormatProfile } from "./profile.ts";
import { cleanAuditText, cleanHeaderField } from "./text.ts";

/** A validated, cleaned batch ready to append; event text is already one line and capped. */
export type NormalizedAuditBatch = {
  /** Session id, 6 to 64 characters of `A-Z a-z 0-9 _ -`. */
  sessionId: string;
  /** When the session opened, ms since epoch, corrected for device clock skew. */
  openedAt: number;
  /** Numeric user id; empty when absent or invalid. */
  userId: string;
  /** Cleaned display name; empty when absent. */
  userName: string;
  /** App version, cleaned. */
  version: string;
  /** Screen size such as `1280x720`; empty when invalid. */
  screen: string;
  /** Valid events, with timestamps corrected for clock skew. */
  events: AuditEvent[];
};

const SESSION_ID = /^[A-Za-z0-9_-]{6,64}$/;
const USER_ID = /^\d{1,20}$/;
const SCREEN = /^\d{2,5}x\d{2,5}$/;

/** A wrong device clock cannot scramble the timeline. */
const MAX_FUTURE_MS = 60_000;
const MAX_PAST_MS = 24 * 60 * 60_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/**
 * Validates and cleans a batch body from the screen or the server. Returns `null` when the batch is not usable
 * (no session, no valid event, or a `schemaVersion` this transport does not
 * know). Extra fields are ignored (`source` among them: it is not printed);
 * `schemaVersion` is optional.
 *
 * Contract: `sentAt` is the device clock **at the moment of sending**
 * (recomputed at each attempt, never stored with the batch), and each event
 * carries its `n`, increasing and unique in the session.
 */
export function normalizeAuditBatch(
  body: unknown,
  now: number,
  profile: AuditFormatProfile,
): NormalizedAuditBatch | null {
  if (!isRecord(body)) return null;
  const schemaVersion = body["schemaVersion"];
  if (
    schemaVersion !== undefined &&
    schemaVersion !== null &&
    schemaVersion !== AUDIT_SCHEMA_VERSION
  ) {
    return null;
  }
  const sessionId = String(body["sessionId"] ?? "").trim();
  if (!SESSION_ID.test(sessionId)) return null;
  const rawEvents: unknown[] = Array.isArray(body["events"]) ? body["events"] : [];

  const sentAt = Number(body["sentAt"]);
  const skew = Number.isFinite(sentAt) ? now - sentAt : 0;
  const correct = (value: unknown): number => {
    const at = Number(value);
    if (!Number.isFinite(at)) return now;
    return Math.min(now + MAX_FUTURE_MS, Math.max(now - MAX_PAST_MS, at + skew));
  };

  const seen = new Set<number>();
  const events: AuditEvent[] = [];
  for (const raw of rawEvents.slice(0, profile.maxEventsPerBatch)) {
    if (!isRecord(raw)) continue;
    const n = raw["n"];
    if (typeof n !== "number" || !Number.isSafeInteger(n) || n < 1 || n > profile.maxEventNumber) {
      continue;
    }
    if (seen.has(n) || typeof raw["text"] !== "string") continue;
    const text = cleanAuditText(raw["text"], profile);
    if (!text) continue;
    seen.add(n);
    const rawKind = raw["kind"];
    const kind =
      typeof rawKind === "string" && Object.hasOwn(profile.labels, rawKind)
        ? (rawKind as AuditEvent["kind"])
        : "info";
    events.push({ n, at: correct(raw["at"]), kind, text });
  }
  events.sort((a, b) => a.n - b.n);
  const earliest = events[0];
  if (!earliest) return null;

  const userId = String(body["userId"] ?? "").trim();
  const screen = String(body["screen"] ?? "").trim();
  return {
    sessionId,
    openedAt: correct(body["openedAt"] ?? earliest.at),
    userId: USER_ID.test(userId) ? userId : "",
    userName: cleanHeaderField(body["userName"], 60, profile),
    version: cleanHeaderField(body["version"], 20, profile).replace(/\s/g, "") || "?",
    screen: SCREEN.test(screen) ? screen : "",
    events,
  };
}

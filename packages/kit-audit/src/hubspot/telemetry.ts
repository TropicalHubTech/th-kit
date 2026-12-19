/** Device telemetry of a record: the `disp`, `bench` and `saude` lines of each session, already parsed. */
import {
  parseBenchLine,
  parseDeviceLine,
  mergeHealthMore,
  parseHealthLine,
  parseHealthMoreLine,
  parseLoadLine,
  type BenchResult,
  type DeviceProfile,
  type HealthMore,
  type HealthSummary,
  type LoadSummary,
} from "../core/index.ts";
import { decodeAuditValue } from "./codec.ts";
import { parseAuditLine } from "./line.ts";
import { parseAuditLog, sessionsOf } from "./model.ts";
import { DEFAULT_FORMAT_PROFILE, type AuditFormatProfile } from "./profile.ts";

/** Telemetry of one session of the record. */
export type SessionTelemetry = {
  /** Session id as printed in the header. */
  sessionId: string;
  /** Start label of the session, `dd/MM/yyyy HH:mm:ss`. */
  startedAt: string;
  /** App version of the session header. */
  version: string;
  /** Last device profile line of the session, when present. */
  device?: DeviceProfile;
  /** Last benchmark line of the session, when present. */
  bench?: BenchResult;
  /** Every benchmark line, in order (the drift needs the history). */
  benchRuns: BenchResult[];
  /** Initial page load of the session (last one), when present. */
  load?: LoadSummary;
  /** Per-minute summaries, in order. */
  health: HealthSummary[];
};

/**
 * Reads the device telemetry of a record, per session. Accepts the stored
 * value (plain or compressed) or the decoded text; sessions without any
 * telemetry line are left out, lines that do not parse are skipped, and a
 * corrupt compressed value gives an empty list. Never throws.
 *
 * @param log value of the property or decoded record text
 * @param profile profile the record was written with. Default: `DEFAULT_FORMAT_PROFILE`.
 */
export function readSessionTelemetry(
  log: unknown,
  profile: AuditFormatProfile = DEFAULT_FORMAT_PROFILE,
): SessionTelemetry[] {
  const decoded = decodeAuditValue(log, profile);
  if (decoded === null) return [];
  const out: SessionTelemetry[] = [];
  for (const session of sessionsOf(parseAuditLog(decoded, profile))) {
    const entry: SessionTelemetry = {
      sessionId: session.id,
      startedAt: session.startedLabel,
      version: session.version,
      benchRuns: [],
      health: [],
    };
    let found = false;
    const more: HealthMore[] = [];
    for (const line of session.lines) {
      const parsed = parseAuditLine(line, profile);
      if (!parsed) continue;
      if (parsed.kind === "device") {
        const device = parseDeviceLine(parsed.text);
        if (device) {
          entry.device = device;
          found = true;
        }
      } else if (parsed.kind === "bench") {
        const bench = parseBenchLine(parsed.text);
        if (bench) {
          entry.bench = bench;
          entry.benchRuns.push(bench);
          found = true;
        }
      } else if (parsed.kind === "health") {
        const load = parseLoadLine(parsed.text);
        if (load) {
          entry.load = load;
          found = true;
          continue;
        }
        const continuation = parseHealthMoreLine(parsed.text);
        if (continuation) {
          more.push(continuation);
          continue;
        }
        const health = parseHealthLine(parsed.text);
        if (health) {
          entry.health.push(health);
          found = true;
        }
      }
    }
    if (more.length > 0) entry.health = mergeHealthMore(entry.health, more);
    if (found) out.push(entry);
  }
  return out;
}

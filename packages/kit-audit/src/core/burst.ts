/**
 * Summary of many changes at once: the server return, or a bulk update by the
 * user (spreadsheet). It closes after a quiet period, or earlier if it grows
 * too much, and never keeps more than `MAX_BURST_DETAILS` texts.
 */
import type { AuditKind } from "./event.ts";
import type { FieldChange } from "./field-diff.ts";
import { resolveTimers, type AuditTimers } from "./timers.ts";

const MAX_BURST_DETAILS = 6;
const MAX_BURST_GROUPS = 500;
const MAX_BURST_MS = 5_000;

/** Options of `createBurst`; timers may be overridden (see `AuditTimers`). */
export type AuditBurstOptions = Partial<AuditTimers> & {
  /** Kind of the summary event. */
  kind: AuditKind;
  /** Receives the summary event. */
  record: (kind: AuditKind, text: string, at?: number) => void;
  /** Silence that closes the burst, in milliseconds. Required, no default. */
  quietMs: number;
  /** Writes the summary sentence from the group count, the listed details and how many changes were left out. */
  describe: (entries: number, details: string, rest: number) => string;
};

/**
 * Creates a burst summarizer: `add` collects changes and a single summary is
 * recorded after `quietMs` of silence, or sooner if it grows too much.
 *
 * @example
 * const burst = createBurst({ kind: 'remote', quietMs: 800, record, describe })
 * burst.add('line 1', [{ key: 'qty', label: 'Qty', before: '1', after: '2' }])
 * burst.flush() // records the summary now
 */
export function createBurst(options: AuditBurstOptions) {
  const { kind, record, quietMs, describe } = options;
  const { now, setTimer, clearTimer } = resolveTimers(options);
  let groups = new Map<string, number>();
  let details: string[] = [];
  let total = 0;
  let startedAt = 0;
  let timer: unknown;

  function flush(): void {
    if (timer !== undefined) clearTimer(timer);
    timer = undefined;
    if (groups.size === 0) return;
    record(kind, describe(groups.size, details.join("; "), total - details.length), startedAt);
    groups = new Map();
    details = [];
    total = 0;
  }

  function add(label: string, changes: FieldChange[]): void {
    if (groups.size === 0) startedAt = now();
    groups.set(label, (groups.get(label) ?? 0) + changes.length);
    for (const change of changes) {
      total += 1;
      if (details.length < MAX_BURST_DETAILS) {
        details.push(`${label} ${change.label} ${change.before} → ${change.after}`);
      }
    }
    if (timer !== undefined) clearTimer(timer);
    // Too many groups or too long a streak: close now instead of growing.
    if (groups.size >= MAX_BURST_GROUPS || now() - startedAt > MAX_BURST_MS) {
      flush();
      return;
    }
    timer = setTimer(flush, quietMs);
  }

  return {
    /** Adds the changes of one group (`label`) to the open burst. */
    add,
    /** Records the open burst now, if any. */
    flush,
  };
}

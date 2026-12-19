/** Append of a batch to the record: pure, no network and no global clock. */
import { decodeAuditValue, encodeAuditValue, isCompressedAuditValue } from "./codec.ts";
import { createAuditError } from "./errors.ts";
import {
  emptyAuditLog,
  parseAuditLog,
  renderAuditLog,
  type AuditSession,
  DATE_MARK,
} from "./model.ts";
import type { NormalizedAuditBatch } from "./batch.ts";
import type { AuditFormatProfile } from "./profile.ts";
import { pruneAuditLog } from "./prune.ts";
import { formatAuditClock, formatAuditDate, formatAuditDateTime } from "./text.ts";

/** Share of the budget above which `onNearLimit` fires. */
const NEAR_LIMIT_RATIO = 0.8;

/** Sizes reported to `onPrune`; never holds event text. */
export type AuditPruneInfo = {
  /** Session that received the batch. */
  sessionId: string;
  /** Budget the value had to fit, in characters. */
  budget: number;
  /** Characters of the value that will be written. */
  size: number;
  compressed: boolean;
};

/** Sizes reported to `onNearLimit`; never holds event text. */
export type AuditNearLimitInfo = {
  /** Session that received the batch. */
  sessionId: string;
  /** Budget of the value, in characters. */
  budget: number;
  /** Characters of the value that will be written. */
  size: number;
  /** `size / budget` */
  ratio: number;
};

/** Options of `appendAuditBatch`. */
export type AppendOptions = {
  /** Current time in ms, used for the header and notes. Required. */
  now: number;
  /** Label of the environment printed in the header of a new session. Required. */
  env: string;
  /** Characters the value may take. Default: `profile.storedBudget`. */
  budget?: number;
  /** Observation only: runs inside a try/catch and changes nothing that is written. Default: none. */
  onPrune?: (info: AuditPruneInfo) => void;
  /** Observation only, fires above 80% of the budget; same safety as `onPrune`. Default: none. */
  onNearLimit?: (info: AuditNearLimitInfo) => void;
};

/** Result of `appendAuditBatch`. */
export type AppendResult = {
  /** Property value to write (plain or gzip). */
  value: string;
  /** `true` when no event was new, so nothing needs to be written. */
  duplicate: boolean;
  /** Number of events added. */
  appended: number;
  /** `true` when old lines were cut to fit the budget. */
  pruned: boolean;
  /** `true` when `value` is gzip-compressed. */
  compressed: boolean;
};

type Entry = { at: number; kind: string; text: string };

function tailDate(session: AuditSession): string {
  for (let index = session.lines.length - 1; index >= 0; index -= 1) {
    const mark = DATE_MARK.exec(session.lines[index] ?? "");
    if (mark) return mark[1] ?? "";
  }
  return session.startedLabel.slice(0, 10);
}

function eventLabel(kind: string, profile: AuditFormatProfile): string {
  const label = Object.hasOwn(profile.labels, kind)
    ? profile.labels[kind as keyof typeof profile.labels]
    : profile.labels.info;
  return label.padEnd(profile.labelWidth);
}

function appendLines(session: AuditSession, entries: Entry[], profile: AuditFormatProfile): void {
  let date = tailDate(session);
  for (const entry of entries) {
    const entryDate = formatAuditDate(entry.at, profile);
    if (entryDate !== date) {
      session.lines.push(`--- ${entryDate}`);
      date = entryDate;
    }
    session.lines.push(
      `${formatAuditClock(entry.at, profile)} ${eventLabel(entry.kind, profile)}${entry.text}`,
    );
    if (entry.kind === "error") session.errors += 1;
  }
}

function observe(callback: () => void): void {
  try {
    callback();
  } catch {
    // Hooks only observe: a failing hook never changes what is written.
  }
}

/**
 * Appends an already validated batch (see `normalizeAuditBatch`) to the current record value.
 *
 * Only an event whose order number has not been seen in the session enters: the
 * resend of a batch (the answer got lost on the way) duplicates nothing, and a
 * batch larger than the previous one only adds what is new.
 *
 * @param rawValue current value of the property (plain or gzip)
 * @throws an error with `code: 'AUDIT_INTERNAL'` when the result does not fit
 */
export function appendAuditBatch(
  rawValue: unknown,
  batch: NormalizedAuditBatch,
  options: AppendOptions,
  profile: AuditFormatProfile,
): AppendResult {
  const budget = options.budget ?? profile.storedBudget;
  const decoded = decodeAuditValue(rawValue, profile);
  const log = decoded === null ? emptyAuditLog() : parseAuditLog(decoded, profile);
  if (decoded === null) {
    log.preamble.push(
      `(o registro anterior estava ilegível e foi descartado em ${formatAuditDateTime(options.now, profile)})`,
    );
  }

  let session = log.items.find(
    (item): item is AuditSession => item.type === "session" && item.id === batch.sessionId,
  );
  const alreadySeen = session ? session.seq : 0;
  const fresh = batch.events.filter((event) => event.n > alreadySeen);
  const firstFresh = fresh[0];
  if (!firstFresh) {
    const current = String(rawValue ?? "");
    return {
      value: current,
      duplicate: true,
      appended: 0,
      pruned: false,
      compressed: isCompressedAuditValue(current, profile),
    };
  }
  if (!session) {
    session = {
      type: "session",
      id: batch.sessionId,
      startedLabel: formatAuditDateTime(batch.openedAt, profile),
      userId: batch.userId,
      userName: batch.userName,
      env: options.env,
      version: batch.version,
      screen: batch.screen,
      seq: 0,
      errors: 0,
      lines: [],
    };
    log.items.push(session);
  }

  const highest = Math.max(...fresh.map((event) => event.n));
  const missing = highest - session.seq - fresh.length;
  const ordered = [...fresh].sort((a, b) => a.at - b.at || a.n - b.n);
  const entries: Entry[] = ordered.map((event) => ({
    at: event.at,
    kind: event.kind,
    text: event.text,
  }));
  if (missing > 0) {
    // Events the screen dropped or whose batch got lost: the record says so.
    entries.unshift({
      at: ordered[0]?.at ?? firstFresh.at,
      kind: "warn",
      text: `${missing} ${missing === 1 ? "evento não chegou" : "eventos não chegaram"} (limite da tela, falha de envio ou omitidos por tamanho)`,
    });
  }
  appendLines(session, entries, profile);
  session.seq = highest;

  const { log: finalLog, pruned } = pruneAuditLog(log, profile, budget, {
    protectedSessionId: batch.sessionId,
  });
  const encoded = encodeAuditValue(renderAuditLog(finalLog, profile), profile, budget);
  // Never hand back an empty value: the PATCH would wipe the whole record.
  if (!encoded.fits) {
    throw createAuditError("AUDIT_INTERNAL", undefined, "audit record does not fit the budget");
  }
  const size = encoded.value.length;
  if (pruned && options.onPrune) {
    const { onPrune } = options;
    observe(() =>
      onPrune({
        sessionId: batch.sessionId,
        budget,
        size,
        compressed: encoded.compressed,
      }),
    );
  }
  if (size > budget * NEAR_LIMIT_RATIO && options.onNearLimit) {
    const { onNearLimit } = options;
    observe(() =>
      onNearLimit({
        sessionId: batch.sessionId,
        budget,
        size,
        ratio: size / budget,
      }),
    );
  }
  return {
    value: encoded.value,
    duplicate: false,
    appended: fresh.length,
    pruned,
    compressed: encoded.compressed,
  };
}

/**
 * Merges typing in one field into a single edit.
 *
 * Someone typing "1", "10", "105" in the same field made **one** change to the
 * final value; one line per key would drown the record. Keeps the "before" of
 * the first change and the "after" of the last, and only emits once the field
 * is quiet. If the value went back to what it was, nothing is emitted.
 */
import { AUDIT_TIMING } from "./event.ts";
import type { AuditLocale } from "./locale.ts";
import { resolveTimers, type AuditTimers } from "./timers.ts";

type Entry = {
  label: string;
  before: string;
  after: string;
  at: number;
  timer: unknown;
};

/** Options of `createEditCoalescer`; timers may be overridden (see `AuditTimers`). */
export type EditCoalescerOptions = Partial<AuditTimers> & {
  /** Receives the final edit sentence and the time of its last change. */
  emit: (text: string, at: number) => void;
  /** Words used to write the edit sentence. */
  locale: AuditLocale;
  /** Silence in a field that closes its edit, in milliseconds. Default: `AUDIT_TIMING.editQuietMs` (1200). */
  quietMs?: number;
};

/**
 * Creates a coalescer that merges typing in one field into a single edit.
 *
 * @example
 * const coalescer = createEditCoalescer({
 *   emit: (text) => console.log(text),
 *   locale: ptBR
 * })
 * coalescer.note('price', 'Price', '1', '10', Date.now())
 * coalescer.note('price', 'Price', '10', '105', Date.now())
 * coalescer.flushAll() // one edit: 1 → 105
 */
export function createEditCoalescer(options: EditCoalescerOptions) {
  const quietMs = options.quietMs ?? AUDIT_TIMING.editQuietMs;
  const { setTimer, clearTimer } = resolveTimers(options);
  const entries = new Map<string, Entry>();

  function release(key: string): void {
    const entry = entries.get(key);
    if (!entry) return;
    entries.delete(key);
    clearTimer(entry.timer);
    if (entry.before === entry.after) return;
    options.emit(options.locale.edit(entry.label, entry.before, entry.after), entry.at);
  }

  return {
    /** Notes a change in the field `key`; `label` opens the record line and `at` is the epoch-millisecond time. */
    note(key: string, label: string, before: string, after: string, at: number) {
      const existing = entries.get(key);
      if (existing) clearTimer(existing.timer);
      entries.set(key, {
        label,
        before: existing ? existing.before : before,
        after,
        at,
        timer: setTimer(() => release(key), quietMs),
      });
    },
    /** Emits every open edit now, without waiting for the quiet period. */
    flushAll(): void {
      for (const key of entries.keys()) release(key);
    },
    /** Number of fields with an edit still open. */
    get pending(): number {
      return entries.size;
    },
  };
}

/** The object returned by `createEditCoalescer`. */
export type EditCoalescer = ReturnType<typeof createEditCoalescer>;

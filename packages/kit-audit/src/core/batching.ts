/**
 * Batching pieces of the recorder: the event buffer, how a batch is cut from
 * it and how a finished send is subtracted from the pending batch. Pure state
 * in, state out; the timing decisions stay in `recorder.ts`.
 */
import { AUDIT_LIMITS, type AuditBatch, type AuditEvent, type AuditKind } from "./event.ts";
import type { AuditLocale } from "./locale.ts";

/** Event waiting in the buffer: it gets its order number when it is sent. */
export type PendingEvent = Omit<AuditEvent, "n">;

/** Only these kinds become "×N" when repeated in a row. */
export const REPEATABLE_KINDS: ReadonlySet<AuditKind> = new Set([
  "click",
  "nav",
  "error",
  "warn",
  "info",
]);

/** Mutable state of the event buffer, shared by `trimBuffer` and `takeEvents`. */
export type AuditBufferState = {
  /** Events waiting to be sent, oldest first. */
  buffer: PendingEvent[];
  /** Last order number handed out. */
  counter: number;
  /** Events thrown away by overflow, to be told in the record. */
  dropped: number;
};

/** Drops events above `AUDIT_LIMITS.bufferEvents`, oldest non-error first, and counts them in `state.dropped`. */
export function trimBuffer(state: AuditBufferState): void {
  while (state.buffer.length > AUDIT_LIMITS.bufferEvents) {
    state.dropped += 1;
    // The error is what is worth keeping most; non-errors leave first.
    const index = state.buffer.findIndex((event) => event.kind !== "error");
    state.buffer.splice(index < 0 ? 0 : index, 1);
  }
}

/**
 * Cuts the next batch from the buffer, assigning order numbers, and prepends a
 * warning when events were dropped. Mutates `state`.
 *
 * @param state Buffer, counter and dropped count.
 * @param locale Words for the dropped-events warning.
 * @param limit Maximum events to take. Default: `AUDIT_LIMITS.batchEvents`.
 * @param usedCharacters Characters already used by events carried in the same batch. Default: 0.
 */
export function takeEvents(
  state: AuditBufferState,
  locale: AuditLocale,
  limit: number = AUDIT_LIMITS.batchEvents,
  usedCharacters = 0,
): AuditEvent[] {
  const { buffer } = state;
  const taken: AuditEvent[] = [];
  if (state.dropped > 0 && buffer.length > 0) {
    buffer.unshift({
      at: buffer[0]!.at,
      kind: "warn",
      text: locale.droppedEvents(state.dropped),
    });
    state.dropped = 0;
  }
  let characters = usedCharacters;
  while (buffer.length > 0 && taken.length < limit && state.counter < AUDIT_LIMITS.maxEventNumber) {
    const next = buffer[0]!;
    const cost = next.text.length + 48;
    if (
      (taken.length > 0 || usedCharacters > 0) &&
      characters + cost > AUDIT_LIMITS.batchCharacters
    ) {
      break;
    }
    characters += cost;
    // The order number is given when the event leaves, so it grows with the
    // sending order (the destination drops numbers it already has).
    state.counter += 1;
    taken.push({ n: state.counter, ...buffer.shift()! });
  }
  return taken;
}

/**
 * A send finished: forget only the events it carried. A background finalize
 * may have replaced `pending` with a bigger batch while the send was in
 * flight, and the extra events must stay for the next attempt.
 */
export function dropCovered(pending: AuditBatch | null, sent: AuditBatch): AuditBatch | null {
  if (!pending) return null;
  const highest = sent.events[sent.events.length - 1]?.n ?? 0;
  const rest = pending.events.filter((event) => event.n > highest);
  return rest.length > 0 ? { ...pending, events: rest } : null;
}

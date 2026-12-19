/**
 * Single point through which the rest of the app tells the audit something.
 *
 * Whoever has something to record only calls `recordAudit`; it knows neither
 * the recorder, the network nor the session. With no sink installed (server,
 * test, screen without a record) the call does nothing, and `auditActive()`
 * lets callers that build expensive text skip the work.
 */
import type { AuditKind } from "./event.ts";

/** Function that receives what the app reports to the audit: a kind, a text and an optional epoch-millisecond time. */
export type AuditSink = (kind: AuditKind, text: string, at?: number) => void;

let sink: AuditSink | null = null;

/**
 * Installs the sink that receives every `recordAudit` call and returns the
 * function that removes it (only if it is still the same one).
 *
 * @example
 * const remove = installAuditSink((kind, text) => console.log(kind, text))
 * recordAudit('info', 'hello')
 * remove()
 */
export function installAuditSink(next: AuditSink): () => void {
  sink = next;
  return () => {
    if (sink === next) sink = null;
  };
}

/** Whether a sink is installed; lets callers skip building expensive text. */
export function auditActive(): boolean {
  return sink !== null;
}

/**
 * Reports a fact to the installed sink; does nothing when there is none.
 * Never throws: the audit must not break what the user is doing.
 *
 * @param kind Category of the event.
 * @param text Human sentence; the recorder redacts and caps it.
 * @param at Time of the event in epoch milliseconds. Default: the sink's own clock.
 */
export function recordAudit(kind: AuditKind, text: string, at?: number): void {
  if (!sink) return;
  try {
    sink(kind, text, at);
  } catch {
    // An audit failure is never a screen failure.
  }
}

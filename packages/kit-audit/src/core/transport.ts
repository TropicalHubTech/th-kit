/**
 * The destination of the audit: where batches go. The core only knows this
 * interface; each destination (HTTP route, HubSpot, OpenTelemetry later) is
 * an adapter.
 */
import type { AuditBatch } from "./event.ts";

/** What a destination answers to a send: accepted, worth retrying, or refused. */
export type AuditSendResult =
  /** Entered (or had already entered). */
  | { ok: true }
  /** Failed for a reason that may pass (network, 5xx, 429): try again. */
  | { ok: false; retry: true }
  /** The destination refused this batch: trying again changes nothing. */
  | { ok: false; retry: false; fatal?: boolean };

/** A destination of audit batches; implement it to send events anywhere. */
export type AuditTransport = {
  /** Delivers one batch; `keepalive` is set when the page is leaving. Should resolve, not throw (a throw counts as a retryable failure). */
  send: (batch: AuditBatch, options?: { keepalive?: boolean }) => Promise<AuditSendResult>;
  /** `true` when the environment accepted to deliver after the page dies. */
  beacon?: (batch: AuditBatch) => boolean;
};

/**
 * Maps an HTTP status to a send result: 2xx ok, 404/405 fatal (the recorder
 * stops), 408/429/5xx retryable (except 500/502), anything else refused.
 *
 * @example
 * classifyHttpStatus(429) // { ok: false, retry: true }
 */
export function classifyHttpStatus(status: number): AuditSendResult {
  if (status >= 200 && status < 300) return { ok: true };
  if (status === 404 || status === 405) {
    // Missing route (old API) or an object the destination does not know:
    // insisting only produces lost calls.
    return { ok: false, retry: false, fatal: true };
  }
  if (status === 500 || status === 502) {
    // Internal defect / not configured / upstream refusal: repeating changes
    // nothing, and the refusal counter ends the session after 3.
    return { ok: false, retry: false };
  }
  if (status === 408 || status === 429 || status >= 500) {
    return { ok: false, retry: true };
  }
  return { ok: false, retry: false };
}

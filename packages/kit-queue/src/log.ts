import type { LogFields, QueueLogger } from "./types.ts";

/** The only log keys the queue emits. Fields are always a subset of: workerId, jobId, kind, queue, attempt, durationMs, delayMs, error, permanent, outcome, count, name. */
export const LOG_KEYS = [
  "worker_started",
  "worker_stopped",
  "claim_failed",
  "job_succeeded",
  "job_retry_scheduled",
  "job_dead",
  "job_released_on_shutdown",
  "job_result_discarded_lease_lost",
  "job_state_update_failed",
  "lease_lost",
  "lease_renew_failed",
  "lease_recovered",
  "sweep_failed",
  "retention_purged",
  "purge_failed",
  "queued_jobs_without_handler",
  "unhandled_check_failed",
  "listen_unavailable_polling_only",
  "outcome_hook_failed",
  "error_hook_failed",
  "recurring_enqueued",
  "recurring_already_enqueued",
  "recurring_enqueue_failed",
] as const;

export type LogKey = (typeof LOG_KEYS)[number];

export const silentLogger: QueueLogger = { info() {}, warn() {}, error() {} };

/** One JSON line per event on the console. */
export const consoleLogger: QueueLogger = {
  info: (key, fields) => console.log(JSON.stringify({ level: "info", key, ...fields })),
  warn: (key, fields) => console.warn(JSON.stringify({ level: "warn", key, ...fields })),
  error: (key, fields) => console.error(JSON.stringify({ level: "error", key, ...fields })),
};

export type { LogFields };

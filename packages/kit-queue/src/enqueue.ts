import { QueueDeclarationError } from "./errors.ts";
import type { Dedupe, EnqueueResult, JobDefinition, QueueStore } from "./types.ts";

export interface EnqueueOptions {
  /** Same key on the same queue never enqueues twice (double click, webhook retry, recurring tick). */
  idempotencyKey?: string;
  /** Not before this time. Default: now. */
  runAt?: Date;
  /** Lower runs first. Default 0. */
  priority?: number;
  /** At most one job of the queue with this key runs at a time, across every worker and process; the others wait. */
  concurrencyKey?: string;
  /**
   * With `concurrencyKey`: add nothing while a job of the key waits (`"queued"`), or waits or runs (`"active"`). Use `"queued"`
   * for work that reads the latest state when it runs: one waiting job always covers every change made before it starts.
   */
  dedupe?: Dedupe;
}

/**
 * Puts a job in the queue. The payload is validated by the job's schema first, so a wrong payload never reaches the table.
 * For "the job exists exactly when my change committed", pass a store built on the same transaction
 * (`createPostgresStore(fromBunSql(tx))`) or use `enqueueJob` from `/postgres`.
 */
export async function enqueue<P>(
  store: QueueStore,
  job: JobDefinition<P, unknown>,
  payload: P,
  options: EnqueueOptions = {},
): Promise<EnqueueResult> {
  let parsed: P;
  try {
    parsed = job.parse(payload);
  } catch (error) {
    throw new QueueDeclarationError(
      `enqueue("${job.kind}"): the payload does not match the job's schema (${error instanceof Error ? error.message : String(error)}). Fix the caller.`,
    );
  }
  if (options.priority !== undefined && !Number.isInteger(options.priority))
    throw new QueueDeclarationError(`enqueue("${job.kind}"): priority must be an integer.`);
  if (options.dedupe !== undefined && !options.concurrencyKey)
    throw new QueueDeclarationError(
      `enqueue("${job.kind}"): dedupe needs a concurrencyKey. Pass the key that names the work, or drop dedupe.`,
    );
  return store.enqueue({
    queue: job.queue,
    kind: job.kind,
    payload: parsed,
    maxAttempts: job.attempts,
    priority: options.priority,
    runAt: options.runAt,
    idempotencyKey: options.idempotencyKey,
    concurrencyKey: options.concurrencyKey,
    dedupe: options.dedupe,
  });
}

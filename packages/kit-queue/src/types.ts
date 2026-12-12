import type { LogKey } from "./log.ts";

export interface Clock {
  now(): Date;
}

export const systemClock: Clock = { now: () => new Date() };

/** The smallest SQL surface the queue needs. `fromBunSql` in `/postgres` adapts a Bun `SQL` pool or transaction. */
export interface SqlRunner {
  query<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<T[]>;
}

/** A zod-style object with `parse`, or a plain function. Both must throw on invalid input and return the typed payload. */
export type PayloadSchema<P> = ((value: unknown) => P) | { parse(value: unknown): P };

export type JobStatus = "queued" | "running" | "succeeded" | "failed";

export interface JobRecord {
  /** bigint ids come back as strings. */
  id: string;
  queue: string;
  kind: string;
  payload: unknown;
  /** Attempts started, this one included. */
  attempts: number;
  maxAttempts: number;
}

export interface JobInspection extends JobRecord {
  status: JobStatus;
  runAt: Date;
  finishedAt: Date | null;
  lockedBy: string | null;
  lastError: string | null;
  idempotencyKey: string | null;
  concurrencyKey: string | null;
}

export interface NewJob {
  queue: string;
  kind: string;
  payload: unknown;
  /** Lower runs first. */
  priority?: number | undefined;
  runAt?: Date | undefined;
  maxAttempts: number;
  /** Same key on the same queue never enqueues twice. */
  idempotencyKey?: string | undefined;
  /** At most one job of a queue with this key is running at a time; the others wait their turn. */
  concurrencyKey?: string | undefined;
  /**
   * With a `concurrencyKey`: add nothing while a job of the key waits (`queued`), or waits or runs (`active`). The existing job's
   * id is returned with `created: false`.
   */
  dedupe?: Dedupe | undefined;
}

export type Dedupe = "queued" | "active";

export interface EnqueueResult {
  id: string;
  /** False when the idempotency key already had a job (nothing was added). */
  created: boolean;
}

export interface RecoveredJob {
  id: string;
  kind: string;
  outcome: "requeued" | "dead";
}

/**
 * Every state change is guarded by "I still hold the lease" (`locked_by = me AND status = 'running'`): a worker whose
 * lease was lost can never overwrite the new owner's result. A `false` return means the job is no longer ours.
 */
export interface QueueStore {
  enqueue(job: NewJob): Promise<EnqueueResult>;
  /**
   * Takes up to `limit` runnable jobs of one queue in one round trip. SKIP LOCKED: concurrent claimers never share a row. A job
   * whose `concurrencyKey` has a running job is left waiting, and at most one job of each key is taken.
   */
  claim(input: {
    queue: string;
    workerId: string;
    kinds: readonly string[];
    limit: number;
  }): Promise<JobRecord[]>;
  /** Extends the lease of every id still ours (one round trip); returns those that are. */
  renewLeases(ids: readonly string[], workerId: string): Promise<string[]>;
  complete(id: string, workerId: string, options: { clearPayload: boolean }): Promise<boolean>;
  requeue(id: string, workerId: string, delayMs: number, error: string): Promise<boolean>;
  fail(
    id: string,
    workerId: string,
    error: string,
    options: { clearPayload: boolean },
  ): Promise<boolean>;
  /** Shutdown: hand an interrupted job back without spending an attempt. */
  release(id: string, workerId: string): Promise<boolean>;
  /**
   * Running jobs whose lease expired: back to the queue while attempts remain, dead otherwise. A job that dies this way and is of a
   * `sensitiveKinds` kind has its payload wiped, like any other final state; a requeued one keeps it (the retry needs it).
   * `attemptLimits` maps a kind to its declared attempts: for those kinds it replaces the row's `max_attempts` (the declaration
   * is the authority, so a single-attempt kind is never requeued); kinds not listed keep the row's value. The worker passes it.
   */
  recoverStale(
    leaseMs: number,
    sensitiveKinds?: readonly string[],
    attemptLimits?: Readonly<Record<string, number>>,
  ): Promise<RecoveredJob[]>;
  /** An operator sends a dead job back; attempts start over. */
  retryDead(id: string): Promise<boolean>;
  /** Queued jobs of kinds no worker here handles (a newer deploy enqueued a kind this version lacks). */
  countUnhandled(
    handledKinds: readonly string[],
  ): Promise<{ kind: string; queue: string; count: number }[]>;
  /** Deletes finished jobs older than the retention. Returns how many. */
  purgeFinished(retention: { succeededDays: number; failedDays: number }): Promise<number>;
  inspect(id: string): Promise<JobInspection | null>;
  /** Wake-up on new work (LISTEN/NOTIFY). Optional: without it the worker polls. */
  listen?(onWake: (queue: string) => void): Promise<{ close(): Promise<void> | void }>;
}

export interface QueueConnection {
  store: QueueStore;
  /** What handlers get as `context.db`: the pool of that queue. */
  db: SqlRunner;
}

/** Where jobs live. A worker opens one connection per queue (its own pool) and one for maintenance. */
export interface QueueDriver {
  /** `slots` is that queue's concurrency: a driver sizes the queue's pool from it. */
  openQueue(queue: string, slots: number): QueueConnection;
  openSystem(): QueueConnection;
  close(): Promise<void>;
}

export type LogFields = Record<string, string | number | boolean | null>;

export interface QueueLogger {
  info(key: LogKey, fields: LogFields): void;
  warn(key: LogKey, fields: LogFields): void;
  error(key: LogKey, fields: LogFields): void;
}

export interface BackoffPolicy {
  /** Delay before attempt 2; doubles every attempt up to `maxMs`, with jitter. */
  baseMs: number;
  maxMs: number;
}

export interface JobContext<P> {
  job: JobRecord;
  /** The payload, parsed by the job's schema. */
  payload: P;
  attempt: number;
  maxAttempts: number;
  /** The pool of this job's queue: a slow queue can only exhaust its own connections. */
  db: SqlRunner;
  /** Aborted on timeout, lost lease or hard shutdown. Pass it to fetch. */
  signal: AbortSignal;
  log: QueueLogger;
}

interface OutcomeBase<P> {
  job: JobRecord;
  payload: P;
}

/** What happened to a job, reported after the state was stored (and only if this worker still held the lease). */
export type JobOutcome<P, R> =
  | (OutcomeBase<P> & { status: "succeeded"; result: R; durationMs: number })
  | (OutcomeBase<P> & { status: "retrying"; error: string; delayMs: number })
  | (OutcomeBase<P> & { status: "dead"; error: string; permanent: boolean });

export interface JobDefinition<P = unknown, R = unknown> {
  readonly kind: string;
  readonly queue: string;
  readonly attempts: number;
  readonly backoff: BackoffPolicy;
  readonly timeoutMs: number;
  readonly sensitivePayload: boolean;
  parse(value: unknown): P;
  run(context: JobContext<P>): Promise<R>;
  onOutcome?(outcome: JobOutcome<P, R>): void | Promise<void>;
}

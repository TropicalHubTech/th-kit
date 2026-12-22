// One runner per queue: its own claim loop, its own concurrency limit and its own database pool.
import { PermanentJobError, reasonText, RetryLaterError, safeErrorMessage } from "./errors.ts";
import { computeBackoffMs } from "./backoff.ts";
import type { JobRegistry } from "./job.ts";
import type {
  LogFields,
  JobDefinition,
  JobOutcome,
  JobRecord,
  QueueConnection,
  QueueLogger,
} from "./types.ts";

export interface Timing {
  /** A running job whose lease is older than this is considered lost (worker crashed or hung). */
  leaseMs: number;
  /** The lease of running jobs is renewed at this interval; at most half the lease. */
  heartbeatMs: number;
  /** Fallback when no wake-up arrives (listener down, a delayed retry becoming due). */
  pollMs: number;
  /** How often crashed workers' jobs are recovered. */
  sweepMs: number;
  /** How often finished jobs past retention are deleted. */
  purgeMs: number;
  /** Running jobs get this long to finish on shutdown before they are released. */
  shutdownGraceMs: number;
}

export const DEFAULT_TIMING: Timing = {
  leaseMs: 60_000,
  heartbeatMs: 20_000,
  pollMs: 5_000,
  sweepMs: 30_000,
  purgeMs: 3_600_000,
  shutdownGraceMs: 25_000,
};

export interface RunnerOptions {
  queue: string;
  concurrency: number;
  connection: QueueConnection;
  registry: JobRegistry;
  workerId: string;
  log: QueueLogger;
  timing: Timing;
  random?: (() => number) | undefined;
  onOutcome?: ((outcome: JobOutcome<unknown, unknown>) => void | Promise<void>) | undefined;
  onError?:
    | ((error: unknown, context: { phase: string; queue: string; jobId?: string }) => void)
    | undefined;
}

export interface RunnerStats {
  queue: string;
  concurrency: number;
  running: number;
  lastClaimAt: string | null;
  processed: number;
  failed: number;
}

/** Waits between the tries of storing a success. The heartbeat keeps the lease meanwhile. */
const COMPLETE_RETRY_MS = [50, 250, 1_000];

/** A timer set for longer than this (about 24.8 days) fires at once. */
const MAX_TIMER_MS = 2 ** 31 - 1;

interface InFlight {
  job: JobRecord;
  controller: AbortController;
  done: Promise<void>;
}

export class QueueRunner {
  private readonly inFlight = new Map<string, InFlight>();
  private readonly shutdownReason = new Error("worker_shutdown");
  private stopping = false;
  private woken = false;
  private wake: (() => void) | null = null;
  private loop: Promise<void> | null = null;
  private heartbeat: ReturnType<typeof setInterval> | null = null;
  private lastClaimAt: Date | null = null;
  private processed = 0;
  private failed = 0;

  constructor(private readonly options: RunnerOptions) {}

  start(): void {
    this.loop = this.run();
    this.heartbeat = setInterval(() => void this.renewLeases(), this.options.timing.heartbeatMs);
  }

  /** There may be work: skip the wait. Remembered if the loop is busy, so a wake-up is never lost. */
  nudge(): void {
    this.woken = true;
    this.wake?.();
  }

  stats(): RunnerStats {
    return {
      queue: this.options.queue,
      concurrency: this.options.concurrency,
      running: this.inFlight.size,
      lastClaimAt: this.lastClaimAt?.toISOString() ?? null,
      processed: this.processed,
      failed: this.failed,
    };
  }

  isAlive(): boolean {
    return this.loop !== null && !this.stopping;
  }

  /** Claims and runs jobs until nothing is claimable, then returns how many ran. For tests and one-shot scripts; not while `start()` is running. */
  async processAvailable(): Promise<number> {
    let count = 0;
    for (;;) {
      const jobs = await this.claim(this.options.concurrency);
      if (jobs.length === 0) return count;
      await Promise.all(
        jobs.map((job) => {
          this.begin(job);
          return this.inFlight.get(job.id)?.done;
        }),
      );
      count += jobs.length;
    }
  }

  /** Stop claiming, let running jobs finish for `graceMs`, then abort and release what is left. */
  async stop(graceMs: number = this.options.timing.shutdownGraceMs): Promise<void> {
    this.stopping = true;
    this.nudge();
    try {
      await this.loop;
      await this.drain(graceMs);
    } finally {
      // Only now: a job still running past its lease would be recovered and run a second time by another worker.
      if (this.heartbeat) clearInterval(this.heartbeat);
    }
  }

  private async drain(graceMs: number): Promise<void> {
    if (this.inFlight.size === 0) return;
    const finished = Promise.all([...this.inFlight.values()].map((entry) => entry.done));
    let graceTimer: ReturnType<typeof setTimeout> | undefined;
    const timedOut = await Promise.race([
      finished.then(() => false),
      new Promise<boolean>((resolve) => {
        graceTimer = setTimeout(() => resolve(true), graceMs);
      }),
    ]);
    clearTimeout(graceTimer);
    if (!timedOut) return;
    const interrupted = [...this.inFlight.values()];
    for (const entry of interrupted) entry.controller.abort(this.shutdownReason);
    await Promise.race([finished, new Promise((resolve) => setTimeout(resolve, 2_000).unref())]);
    for (const entry of interrupted) await this.releaseOnShutdown(entry.job);
  }

  private async claim(limit: number): Promise<JobRecord[]> {
    const { connection, queue, workerId, registry } = this.options;
    const free = Math.min(limit, this.options.concurrency - this.inFlight.size);
    if (free <= 0) return [];
    const jobs = await connection.store.claim({
      queue,
      workerId,
      kinds: registry.kinds(queue),
      limit: free,
    });
    if (jobs.length > 0) this.lastClaimAt = new Date();
    return jobs;
  }

  private async run(): Promise<void> {
    const { queue, log } = this.options;
    while (!this.stopping) {
      this.woken = false;
      try {
        for (const job of await this.claim(this.options.concurrency)) this.begin(job);
      } catch (error) {
        // A database blip must not kill the loop: log it and try again at the next tick.
        log.error("claim_failed", { queue, error: safeErrorMessage(error) });
        this.options.onError?.(error, { phase: "claim", queue });
      }
      if (this.woken || this.stopping) continue;
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, this.options.timing.pollMs);
        this.wake = () => {
          clearTimeout(timer);
          resolve();
        };
      });
      this.wake = null;
    }
  }

  private begin(job: JobRecord): void {
    const controller = new AbortController();
    const done = this.execute(job, controller).finally(() => {
      this.inFlight.delete(job.id);
      this.nudge();
    });
    this.inFlight.set(job.id, { job, controller, done });
  }

  private async execute(job: JobRecord, controller: AbortController): Promise<void> {
    const { connection, registry, workerId, log } = this.options;
    const definition = registry.get(job.kind) as JobDefinition | undefined;
    const fields: LogFields = {
      jobId: job.id,
      kind: job.kind,
      queue: job.queue,
      attempt: job.attempts,
    };
    if (!definition) {
      // The claim filters by known kinds, so this only happens if the registry changed under us.
      await connection.store.fail(job.id, workerId, reasonText("no_handler"), {
        clearPayload: false,
      });
      return;
    }
    const clearPayload = definition.sensitivePayload;
    const started = performance.now();
    let payload: unknown = job.payload;
    let result: unknown;
    try {
      try {
        payload = definition.parse(job.payload);
      } catch (error) {
        throw new PermanentJobError(`invalid_payload: ${safeErrorMessage(error)}`);
      }
      result = await this.withTimeout(definition, job, payload, controller);
    } catch (error) {
      // Interrupted by our own shutdown: stop() releases the job (no attempt spent); it did not really fail.
      if (controller.signal.reason === this.shutdownReason) return;
      await this.handleFailure(job, definition, payload, error, clearPayload, fields);
      return;
    }
    const durationMs = Math.round(performance.now() - started);
    let owned: boolean;
    try {
      owned = await this.storeSuccess(job, clearPayload);
    } catch (error) {
      // The row stays "running"; the lease sweep will deal with it.
      log.error("job_state_update_failed", { ...fields, error: safeErrorMessage(error) });
      this.options.onError?.(error, { phase: "handler", queue: job.queue, jobId: job.id });
      return;
    }
    this.processed++;
    log.info(owned ? "job_succeeded" : "job_result_discarded_lease_lost", {
      ...fields,
      durationMs,
    });
    if (owned)
      await this.report(definition, { status: "succeeded", job, payload, result, durationMs });
  }

  /** The work is done: a database that fails for a moment must not turn it into a failure (a second run, or a dead job that succeeded). */
  private async storeSuccess(job: JobRecord, clearPayload: boolean): Promise<boolean> {
    const { store } = this.options.connection;
    for (let tries = 0; ; tries++) {
      try {
        if (await store.complete(job.id, this.options.workerId, { clearPayload })) return true;
        if (tries === 0) return false;
        // An earlier try may have been written and only its answer lost.
        const row = await store.inspect(job.id);
        return row?.status === "succeeded" && row.attempts === job.attempts;
      } catch (error) {
        const delayMs = COMPLETE_RETRY_MS[tries];
        if (delayMs === undefined) throw error;
        await Bun.sleep(delayMs);
      }
    }
  }

  private async withTimeout(
    definition: JobDefinition,
    job: JobRecord,
    payload: unknown,
    controller: AbortController,
  ): Promise<unknown> {
    const timer = setTimeout(
      () => controller.abort(new Error("job_timeout")),
      Math.min(definition.timeoutMs, MAX_TIMER_MS),
    );
    try {
      return await Promise.race([
        definition.run({
          job,
          payload,
          attempt: job.attempts,
          maxAttempts: definition.attempts,
          db: this.options.connection.db,
          signal: controller.signal,
          log: this.options.log,
        }),
        new Promise<never>((_resolve, reject) => {
          controller.signal.addEventListener("abort", () => reject(controller.signal.reason), {
            once: true,
          });
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }

  private async handleFailure(
    job: JobRecord,
    definition: JobDefinition,
    payload: unknown,
    error: unknown,
    clearPayload: boolean,
    fields: LogFields,
  ): Promise<void> {
    const { connection, workerId, log, random } = this.options;
    this.failed++;
    const permanent = error instanceof PermanentJobError;
    // The declaration is the authority: a kind declared single-attempt is never retried, whatever its row says.
    const canRetry = !permanent && job.attempts < definition.attempts;
    const message = safeErrorMessage(error);
    try {
      if (canRetry) {
        const delayMs =
          error instanceof RetryLaterError && Number.isFinite(error.delayMs)
            ? error.delayMs
            : computeBackoffMs(job.attempts, definition.backoff, random);
        const owned = await connection.store.requeue(job.id, workerId, delayMs, message);
        log.warn(owned ? "job_retry_scheduled" : "job_result_discarded_lease_lost", {
          ...fields,
          delayMs,
          error: message,
        });
        if (owned)
          await this.report(definition, {
            status: "retrying",
            job,
            payload,
            error: message,
            delayMs,
          });
      } else {
        const owned = await connection.store.fail(job.id, workerId, message, { clearPayload });
        log.error(owned ? "job_dead" : "job_result_discarded_lease_lost", {
          ...fields,
          error: message,
          permanent,
        });
        if (owned) {
          this.options.onError?.(error, { phase: "handler", queue: job.queue, jobId: job.id });
          await this.report(definition, {
            status: "dead",
            job,
            payload,
            error: message,
            permanent,
          });
        }
      }
    } catch (storeError) {
      // The row stays "running"; the lease sweep will deal with it.
      log.error("job_state_update_failed", { ...fields, error: safeErrorMessage(storeError) });
      this.options.onError?.(storeError, { phase: "handler", queue: job.queue, jobId: job.id });
    }
  }

  /** Typed outcome hooks never take a job down. */
  private async report(
    definition: JobDefinition,
    outcome: JobOutcome<unknown, unknown>,
  ): Promise<void> {
    // Each on its own: a broken job hook must not silence the worker's.
    for (const owner of [definition, this.options])
      try {
        await owner.onOutcome?.(outcome);
      } catch (error) {
        this.options.log.error("outcome_hook_failed", {
          jobId: outcome.job.id,
          kind: outcome.job.kind,
          error: safeErrorMessage(error),
        });
      }
  }

  private async renewLeases(): Promise<void> {
    const { connection, workerId, log } = this.options;
    const ids = [...this.inFlight.keys()];
    if (ids.length === 0) return;
    try {
      const kept = new Set(await connection.store.renewLeases(ids, workerId));
      for (const id of ids) {
        if (kept.has(id)) continue;
        const entry = this.inFlight.get(id);
        if (!entry) continue;
        log.warn("lease_lost", { jobId: id, kind: entry.job.kind, queue: entry.job.queue });
        entry.controller.abort(new Error("lease_lost"));
      }
    } catch (error) {
      // Could not reach the database: keep working, the next beat tries again (the lease spans at least two beats).
      log.warn("lease_renew_failed", { error: safeErrorMessage(error) });
    }
  }

  private async releaseOnShutdown(job: JobRecord): Promise<void> {
    const { connection, registry, workerId, log } = this.options;
    const definition = registry.get(job.kind);
    try {
      if ((definition?.attempts ?? job.maxAttempts) > 1) {
        await connection.store.release(job.id, workerId);
        log.warn("job_released_on_shutdown", { jobId: job.id, kind: job.kind });
      } else {
        // Single-attempt work may have half happened (a payment, a send): leave it for a person.
        await connection.store.fail(job.id, workerId, reasonText("interrupted_by_shutdown"), {
          clearPayload: Boolean(definition?.sensitivePayload),
        });
        log.error("job_dead", {
          jobId: job.id,
          kind: job.kind,
          error: reasonText("interrupted_by_shutdown"),
        });
      }
    } catch (error) {
      log.error("job_state_update_failed", { jobId: job.id, error: safeErrorMessage(error) });
    }
  }
}

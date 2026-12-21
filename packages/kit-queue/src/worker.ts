// The worker process core: a runner per queue (own pool each), wake-ups, lease recovery, retention, recurring jobs.
import { QueueDeclarationError, safeErrorMessage } from "./errors.ts";
import { createJobRegistry } from "./job.ts";
import { silentLogger } from "./log.ts";
import {
  createRecurringScheduler,
  type RecurringDefinition,
  type RecurringScheduler,
} from "./recurring.ts";
import { DEFAULT_TIMING, QueueRunner, type RunnerStats, type Timing } from "./runner.ts";
import {
  systemClock,
  type Clock,
  type JobDefinition,
  type JobOutcome,
  type QueueConnection,
  type QueueDriver,
  type QueueLogger,
} from "./types.ts";

export interface WorkerOptions {
  driver: QueueDriver;
  jobs: readonly JobDefinition<unknown, unknown>[];
  /** The queues this process drains, with the slots (concurrency) of each: `{ default: 4, external: 2 }`. */
  queues: Record<string, number>;
  /**
   * By default a drained queue with no declared job is a boot error (almost always a typo in the queue name). Set this for a
   * worker that drains a queue on purpose before any job exists on it (a shared deployment config, a queue kept for later).
   */
  allowEmptyQueues?: boolean;
  recurring?: readonly RecurringDefinition<unknown>[];
  log?: QueueLogger;
  workerId?: string;
  timing?: Partial<Timing>;
  /** Finished jobs older than this are deleted (checked every `timing.purgeMs`). Without it nothing is deleted. */
  retention?: { succeededDays: number; failedDays: number };
  clock?: Clock;
  /** Typed outcome of every job of this worker (metrics, realtime push). Per-job hooks live on `defineJob`. */
  onOutcome?: (outcome: JobOutcome<unknown, unknown>) => void | Promise<void>;
  /** Error tracking hook: every failure path calls it with ids only, never payloads. */
  onError?: (error: unknown, context: { phase: string; queue: string; jobId?: string }) => void;
  /** Injected in tests for deterministic jitter. */
  random?: () => number;
}

export interface Worker {
  readonly workerId: string;
  start(): Promise<void>;
  /** Graceful shutdown: stop claiming, drain running jobs for `graceMs`, release the rest, close the driver. */
  stop(graceMs?: number): Promise<void>;
  /** Claims and runs everything claimable now, returns how many ran. For tests and one-shot scripts, instead of `start()`. */
  processAvailable(): Promise<number>;
  /** Lease recovery now (also runs every `timing.sweepMs`). */
  sweep(): Promise<void>;
  /** Retention purge now. Returns how many jobs were deleted. */
  purge(): Promise<number>;
  stats(): { workerId: string; listening: boolean; queues: RunnerStats[] };
  isHealthy(): boolean;
  readonly recurring: RecurringScheduler;
}

/** Builds a worker. Declarations are validated here, so a wrong one fails at boot. */
export function createWorker(options: WorkerOptions): Worker {
  const registry = createJobRegistry(options.jobs);
  const log = options.log ?? silentLogger;
  const clock = options.clock ?? systemClock;
  const timing: Timing = { ...DEFAULT_TIMING, ...options.timing };
  if (timing.heartbeatMs * 2 > timing.leaseMs)
    throw new QueueDeclarationError(
      `timing: heartbeatMs (${timing.heartbeatMs}) must be at most half of leaseMs (${timing.leaseMs}), or a healthy job can lose its lease between beats.`,
    );
  // A hook that throws must not stop a claim loop or take the process down.
  const onError: NonNullable<WorkerOptions["onError"]> = (error, context) => {
    try {
      options.onError?.(error, context);
    } catch (hookError) {
      log.error("error_hook_failed", { error: safeErrorMessage(hookError) });
    }
  };
  const queueNames = Object.keys(options.queues);
  if (queueNames.length === 0)
    throw new QueueDeclarationError(
      "createWorker: declare at least one queue, like { default: 4 }.",
    );
  for (const [queue, slots] of Object.entries(options.queues)) {
    if (!Number.isInteger(slots) || slots < 1)
      throw new QueueDeclarationError(
        `createWorker: queue "${queue}" needs an integer concurrency >= 1, got ${slots}.`,
      );
    if (!options.allowEmptyQueues && registry.kinds(queue).length === 0)
      throw new QueueDeclarationError(
        `createWorker: queue "${queue}" is drained here but no job is declared on it (jobs use: ${registry.queues().join(", ") || "none"}). Fix the queue name, or set allowEmptyQueues if the queue is meant to stay empty here.`,
      );
  }
  const workerId = options.workerId ?? `worker-${process.pid}-${crypto.randomUUID().slice(0, 8)}`;

  const runners = new Map<string, QueueRunner>();
  let system: QueueConnection | null = null;
  let sweeper: ReturnType<typeof setInterval> | null = null;
  let purger: ReturnType<typeof setInterval> | null = null;
  let listening = false;
  let listener: { close(): Promise<void> | void } | null = null;
  let scheduler: RecurringScheduler | null = null;

  const systemConnection = (): QueueConnection => (system ??= options.driver.openSystem());
  const ensureRunners = () => {
    if (runners.size > 0) return;
    for (const [queue, slots] of Object.entries(options.queues))
      runners.set(
        queue,
        new QueueRunner({
          queue,
          concurrency: slots,
          // Each queue gets its own connection (its own pool): a slow queue can only exhaust its own.
          connection: options.driver.openQueue(queue, slots),
          registry,
          workerId,
          log,
          timing,
          random: options.random,
          onOutcome: options.onOutcome,
          onError,
        }),
      );
  };

  const getScheduler = (): RecurringScheduler =>
    (scheduler ??= createRecurringScheduler({
      store: systemConnection().store,
      entries: options.recurring ?? [],
      clock,
      log,
      onError: (error, context) => onError(error, { phase: "cron", queue: context.queue }),
    }));

  async function sweep(): Promise<void> {
    try {
      const sensitiveKinds = registry
        .all()
        .filter((job) => job.sensitivePayload)
        .map((job) => job.kind);
      const attemptLimits = Object.fromEntries(
        registry.all().map((job) => [job.kind, job.attempts]),
      );
      const recovered = await systemConnection().store.recoverStale(
        timing.leaseMs,
        sensitiveKinds,
        attemptLimits,
      );
      for (const job of recovered) {
        log.warn("lease_recovered", { jobId: job.id, kind: job.kind, outcome: job.outcome });
        if (job.outcome === "dead")
          onError(new Error("lease_expired"), {
            phase: "lease",
            queue: "",
            jobId: job.id,
          });
      }
      if (recovered.some((job) => job.outcome === "requeued"))
        for (const runner of runners.values()) runner.nudge();
    } catch (error) {
      log.error("sweep_failed", { error: safeErrorMessage(error) });
      onError(error, { phase: "lease", queue: "" });
    }
  }

  async function purge(): Promise<number> {
    if (!options.retention) return 0;
    try {
      const count = await systemConnection().store.purgeFinished(options.retention);
      if (count > 0) log.info("retention_purged", { count });
      return count;
    } catch (error) {
      log.error("purge_failed", { error: safeErrorMessage(error) });
      onError(error, { phase: "purge", queue: "" });
      return 0;
    }
  }

  return {
    workerId,
    get recurring(): RecurringScheduler {
      return getScheduler();
    },
    async start() {
      ensureRunners();
      // Recover what a previous crash left behind before claiming anything new.
      await sweep();
      const store = systemConnection().store;
      if (store.listen) {
        try {
          listener = await store.listen((queue) => runners.get(queue)?.nudge());
          listening = true;
        } catch (error) {
          // Not fatal: polling keeps the queues moving, with up to `pollMs` of extra latency.
          log.warn("listen_unavailable_polling_only", { error: safeErrorMessage(error) });
        }
      }
      for (const runner of runners.values()) runner.start();
      sweeper = setInterval(() => void sweep(), timing.sweepMs);
      if (options.retention) purger = setInterval(() => void purge(), timing.purgeMs);
      getScheduler().start();
      log.info("worker_started", { workerId, queue: queueNames.join(",") });
      try {
        for (const entry of await store.countUnhandled(registry.kinds()))
          log.warn("queued_jobs_without_handler", entry);
      } catch (error) {
        log.warn("unhandled_check_failed", { error: safeErrorMessage(error) });
      }
    },
    async stop(graceMs) {
      if (sweeper) clearInterval(sweeper);
      if (purger) clearInterval(purger);
      scheduler?.stop();
      await Promise.all([...runners.values()].map((runner) => runner.stop(graceMs)));
      await listener?.close();
      await options.driver.close();
      log.info("worker_stopped", { workerId });
    },
    async processAvailable() {
      ensureRunners();
      const counts = await Promise.all(
        [...runners.values()].map((runner) => runner.processAvailable()),
      );
      return counts.reduce((sum, count) => sum + count, 0);
    },
    sweep,
    purge,
    stats: () => ({
      workerId,
      listening,
      queues: [...runners.values()].map((runner) => runner.stats()),
    }),
    isHealthy: () => [...runners.values()].every((runner) => runner.isAlive()),
  };
}

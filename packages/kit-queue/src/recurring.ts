import { QueueDeclarationError, safeErrorMessage } from "./errors.ts";
import { enqueue } from "./enqueue.ts";
import { nextCronTime, parseCron, type CronSchedule } from "./cron.ts";
import { silentLogger } from "./log.ts";
import {
  systemClock,
  type Clock,
  type JobDefinition,
  type QueueLogger,
  type QueueStore,
} from "./types.ts";

export interface RecurringSpec<P> {
  /** Unique name; part of the tick key. */
  name: string;
  job: JobDefinition<P, unknown>;
  /** A five-field cron expression, evaluated in `timeZone`. Give this or `everyMs`. */
  cron?: string;
  /** Fixed interval in ms (at least 1000), aligned to the epoch so every process agrees on the ticks. */
  everyMs?: number;
  /** Default UTC. */
  timeZone?: string;
  payload: P;
}

export interface RecurringDefinition<P = unknown> {
  readonly name: string;
  readonly job: JobDefinition<P, unknown>;
  readonly payload: P;
  readonly schedule: string;
  /** First tick strictly after `after`. */
  nextAfter(after: Date): Date;
}

/** Declares a recurring job. Validated at boot: unknown time zone, bad cron or both/neither of cron and everyMs fail loud. */
export function defineRecurring<P>(spec: RecurringSpec<P>): RecurringDefinition<P> {
  const where = `defineRecurring("${spec.name}")`;
  if (Boolean(spec.cron) === (spec.everyMs !== undefined))
    throw new QueueDeclarationError(`${where}: give exactly one of cron or everyMs.`);
  const timeZone = spec.timeZone ?? "UTC";
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
  } catch {
    throw new QueueDeclarationError(
      `${where}: unknown time zone "${timeZone}". Use an IANA name like "UTC".`,
    );
  }
  try {
    spec.job.parse(spec.payload);
  } catch (error) {
    throw new QueueDeclarationError(
      `${where}: the payload does not match the job's schema (${safeErrorMessage(error)}).`,
    );
  }
  let nextAfter: (after: Date) => Date;
  if (spec.cron) {
    const parsed: CronSchedule = parseCron(spec.cron);
    nextAfter = (after) => nextCronTime(parsed, after, timeZone);
  } else {
    const every = spec.everyMs as number;
    if (!Number.isInteger(every) || every < 1000)
      throw new QueueDeclarationError(`${where}: everyMs must be an integer >= 1000.`);
    nextAfter = (after) => new Date((Math.floor(after.getTime() / every) + 1) * every);
  }
  return {
    name: spec.name,
    job: spec.job,
    payload: spec.payload,
    schedule: spec.cron ? `cron ${spec.cron} (${timeZone})` : `every ${spec.everyMs} ms`,
    nextAfter,
  };
}

/** How long a tick that could not be enqueued waits for the next try: it doubles from the first to the second. */
const FIRST_RETRY_MS = 5_000;
const LONGEST_RETRY_MS = 60_000;

export interface RecurringScheduler {
  /** Enqueues every entry whose tick is due at `now` (default: the clock). Returns how many were newly enqueued here. */
  fireDue(now?: Date): Promise<number>;
  start(): void;
  stop(): void;
}

/**
 * Every process schedules the same entries. The job's idempotency key is the entry name plus the exact scheduled tick, so
 * however many processes run, exactly one enqueue per tick wins (at-most-once per tick). A tick that could not be enqueued (the
 * database was away) is tried again until the next one takes its place. Ticks missed while every process was down are not replayed. The ticks of an entry share a concurrency key, so a run that outlasts its interval is never joined by
 * the next one, on any worker; while one tick already waits, no other is added.
 */
export function createRecurringScheduler(options: {
  store: QueueStore;
  entries: readonly RecurringDefinition<unknown>[];
  clock?: Clock;
  log?: QueueLogger;
  /** Called when enqueuing an entry fails (database down); the scheduler logs it and tries the tick again either way. */
  onError?: (error: unknown, context: { name: string; kind: string; queue: string }) => void;
}): RecurringScheduler {
  const clock = options.clock ?? systemClock;
  const log = options.log ?? silentLogger;
  const entries = options.entries as readonly RecurringDefinition[];
  const seen = new Set<string>();
  for (const entry of entries) {
    if (seen.has(entry.name))
      throw new QueueDeclarationError(
        `Recurring name "${entry.name}" is declared twice. Names are unique.`,
      );
    seen.add(entry.name);
  }
  const nextTick = new Map(entries.map((entry) => [entry.name, entry.nextAfter(clock.now())]));
  /** The entries whose last enqueue failed, and when the timer may try them again. */
  const failed = new Map<string, { count: number; retryAt: number }>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let running = false;

  async function fireDue(now: Date = clock.now()): Promise<number> {
    let created = 0;
    for (const entry of entries) {
      let tick = nextTick.get(entry.name) as Date;
      if (tick.getTime() > now.getTime()) continue;
      // Skip ticks that were missed (a long pause): only the latest due tick fires.
      for (
        let following = entry.nextAfter(tick);
        following.getTime() <= now.getTime();
        following = entry.nextAfter(tick)
      )
        tick = following;
      nextTick.set(entry.name, entry.nextAfter(tick));
      try {
        const result = await enqueue(options.store, entry.job, entry.payload, {
          idempotencyKey: `recurring:${entry.name}:${tick.toISOString()}`,
          // A tick never runs beside the previous one, in this process or in another, and at most one waits for it: a run that
          // hangs leaves one tick behind it, not one for every interval it lasted.
          // The kind is part of it: a tick left by a version whose kind nobody handles any more holds no one back.
          concurrencyKey: `recurring:${entry.job.kind}:${entry.name}`,
          dedupe: "queued",
        });
        failed.delete(entry.name);
        if (result.created) created += 1;
        log.info(result.created ? "recurring_enqueued" : "recurring_already_enqueued", {
          name: entry.name,
          kind: entry.job.kind,
        });
      } catch (error) {
        // The tick stays due. Its idempotency key makes another try safe, even when this one was written and only the answer was lost.
        nextTick.set(entry.name, tick);
        const count = (failed.get(entry.name)?.count ?? 0) + 1;
        const wait = Math.min(FIRST_RETRY_MS * 2 ** (count - 1), LONGEST_RETRY_MS);
        failed.set(entry.name, { count, retryAt: clock.now().getTime() + wait });
        log.error("recurring_enqueue_failed", {
          name: entry.name,
          kind: entry.job.kind,
          error: safeErrorMessage(error),
        });
        try {
          options.onError?.(error, {
            name: entry.name,
            kind: entry.job.kind,
            queue: entry.job.queue,
          });
        } catch {
          // A broken error hook must not stop the other entries.
        }
      }
    }
    return created;
  }

  function arm(): void {
    if (!running) return;
    const soonest = Math.min(
      ...[...nextTick].map(([name, tick]) =>
        Math.max(tick.getTime(), failed.get(name)?.retryAt ?? 0),
      ),
    );
    // setTimeout cannot exceed ~24.8 days: wake early and re-arm.
    const delay = Math.min(Math.max(soonest - clock.now().getTime(), 0), 2 ** 31 - 1);
    timer = setTimeout(() => {
      void fireDue().finally(arm);
    }, delay);
  }

  return {
    fireDue,
    start() {
      if (running || entries.length === 0) return;
      running = true;
      arm();
    },
    stop() {
      running = false;
      if (timer) clearTimeout(timer);
      timer = null;
    },
  };
}

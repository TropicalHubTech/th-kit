/**
 * CPU benchmark (the `bench` line): a fixed synthetic task of about 50 ms,
 * three times, inside a Worker so the page is never blocked. It runs only
 * when the page is visible and idle, the battery is not low, at most once an
 * hour, and never retries a Worker the browser blocked.
 */
import {
  computeBenchIndex,
  detectBenchDrift,
  formatBenchLine,
  round1,
  shouldRunBench,
  type BenchRun,
} from "../../core/index.ts";
import { whenIdle, type DeviceEnv } from "./env.ts";
import type { GroupContext, Installed } from "./types.ts";

/** Iterations of the synthetic task; tuned so a current laptop takes about 50 ms (calibrated on a recent desktop Chrome: 17M iterations take about 50 ms). */
export const BENCH_ITERATIONS = 17_000_000;
/** Timed runs per benchmark. */
export const BENCH_RUNS = 3;
/** First attempt, ms after the collector starts. */
const FIRST_ATTEMPT_MS = 3_000;
/** Wait between attempts; the once-an-hour rule is `shouldRunBench`'s. */
const POLL_MS = 5 * 60_000;
/** Wait before looking again when the benchmark has not run yet. */
const RETRY_MS = 10_000;
/** No input for this long and the page counts as idle. */
const IDLE_MS = 3_000;
/** No input for this long and the page counts as quiet (the page itself is not the load). */
const QUIET_MS = 10_000;
/** A worker that does not answer in this time is abandoned. */
const WORKER_TIMEOUT_MS = 5_000;
/** Below this battery level (and not charging) the benchmark does not run. */
const LOW_BATTERY_PCT = 20;

/** Source of the worker: one warm-up, then the timed runs; the sum is returned so the work cannot be optimized away. */
export const BENCH_WORKER_SOURCE = `self.onmessage = function (message) {
  var iterations = message.data.iterations
  var runs = message.data.runs
  function work(count) {
    var cells = new Float64Array(2048)
    var x = 123456789
    var sum = 0
    for (var i = 0; i < count; i++) {
      x ^= x << 13
      x ^= x >>> 17
      x ^= x << 5
      var slot = (x >>> 0) & 2047
      cells[slot] = cells[slot] * 0.5 + Math.sqrt(((x >>> 0) % 1000) + 1)
      sum += cells[slot]
    }
    return sum
  }
  var sink = work(Math.floor(iterations / 20))
  var timings = []
  for (var run = 0; run < runs; run++) {
    var startedAt = performance.now()
    sink += work(iterations)
    timings.push(performance.now() - startedAt)
  }
  self.postMessage({ timings: timings, sink: sink })
}`;

type WorkerOutcome = { ok: true; runsMs: number[] } | { ok: false };

/** Runs the task in a worker; `{ ok: false }` when Workers, Blobs or object URLs are unavailable or blocked. */
function runInWorker(env: DeviceEnv): Promise<WorkerOutcome> {
  return new Promise((resolve) => {
    if (!env.createWorker) return resolve({ ok: false });
    let created: ReturnType<NonNullable<DeviceEnv["createWorker"]>>;
    try {
      created = env.createWorker(BENCH_WORKER_SOURCE);
    } catch {
      return resolve({ ok: false });
    }
    const { worker, revoke } = created;
    let done = false;
    let timer: unknown;
    const finish = (outcome: WorkerOutcome): void => {
      if (done) return;
      done = true;
      env.clearTimer(timer);
      try {
        worker.terminate();
      } catch {
        // Already gone.
      }
      revoke();
      resolve(outcome);
    };
    worker.onmessage = (event) => {
      const data = event.data as { timings?: unknown } | null;
      const timings = Array.isArray(data?.timings)
        ? (data.timings as unknown[]).filter(
            (value): value is number =>
              typeof value === "number" && Number.isFinite(value) && value > 0,
          )
        : [];
      finish(timings.length > 0 ? { ok: true, runsMs: timings } : { ok: false });
    };
    worker.onerror = () => finish({ ok: false });
    timer = env.setTimer(() => finish({ ok: false }), WORKER_TIMEOUT_MS);
    try {
      worker.postMessage({ iterations: BENCH_ITERATIONS, runs: BENCH_RUNS });
    } catch {
      finish({ ok: false });
    }
  });
}

/** Result handed to the collector for the device class. */
export type BenchInstalled = Installed & {
  /** Settles with the index of the first run (or `undefined` when it did not run); the profile waits for it, briefly, to fill the device class. */
  first: Promise<number | undefined>;
};

/** Schedules the benchmark; see the module comment for when it may run. */
export function installBenchmark(ctx: GroupContext): BenchInstalled {
  const { env, page } = ctx;
  const history: BenchRun[] = [];
  let lastRunAt: number | undefined;
  let blocked = false;
  let stopped = false;
  let running = false;
  let timer: unknown;
  let cancelIdle: (() => void) | undefined;
  let settleFirst: (index: number | undefined) => void = () => undefined;
  const first = new Promise<number | undefined>((resolve) => {
    settleFirst = resolve;
  });

  const batteryIsLow = (): boolean => {
    const { levelPct, charging } = page.battery();
    return levelPct !== undefined && levelPct < LOW_BATTERY_PCT && charging !== true;
  };

  const schedule = (ms: number): void => {
    if (stopped) return;
    timer = env.setTimer(() => {
      cancelIdle = whenIdle(env, () => void attempt(), 10_000);
    }, ms);
  };

  async function attempt(): Promise<void> {
    if (stopped || running) return;
    const canRun =
      !blocked &&
      !ctx.isPaused() &&
      !ctx.isOverBudget() &&
      !page.isHidden() &&
      !batteryIsLow() &&
      shouldRunBench({
        lastRunAt,
        now: env.now(),
        isIdle: page.idleForMs() >= IDLE_MS,
      });
    if (!canRun) {
      // Never run yet: look again soon (the device line waits for it); after a run, hourly.
      if (!blocked) schedule(lastRunAt === undefined ? RETRY_MS : POLL_MS);
      return;
    }
    running = true;
    const startedAt = env.now();
    const quiet = page.idleForMs() >= QUIET_MS;
    // Compute Pressure, when it is being observed, answers "is the CPU busy?" directly: it replaces the drift guess.
    const pressure = ctx.hooks.cpuPressureNow?.();
    const outcome = await runInWorker(env);
    running = false;
    if (stopped) return settleFirst(undefined);
    if (!outcome.ok) {
      // Said once: the benchmark never retries a blocked worker.
      blocked = true;
      ctx.guard(() => ctx.record("bench", formatBenchLine({ worker: false }, ctx.locale)));
      settleFirst(undefined);
      return;
    }
    lastRunAt = startedAt;
    const index = computeBenchIndex(outcome.runsMs);
    if (index !== undefined) {
      history.push({ at: startedAt, index, quiet });
    }
    ctx.guard(() => {
      const drift = detectBenchDrift(history);
      const contention =
        pressure === undefined
          ? drift?.cpuContention === true
          : quiet && (pressure === "serious" || pressure === "critical");
      ctx.record(
        "bench",
        formatBenchLine(
          {
            ...(index === undefined ? {} : { idx: index }),
            runs_ms: outcome.runsMs.map(round1),
            worker: true,
            ...(drift ? { drift_pct: drift.benchDrift_pct } : {}),
            ...(contention ? { cpuCont: true } : {}),
          },
          ctx.locale,
        ),
      );
    });
    settleFirst(index);
    schedule(POLL_MS);
  }

  schedule(FIRST_ATTEMPT_MS);
  return {
    first,
    stop() {
      stopped = true;
      env.clearTimer(timer);
      cancelIdle?.();
      settleFirst(undefined);
    },
  };
}

/**
 * CPU pressure from the Compute Pressure API (group `cpuPressure`, explicit
 * opt-in). The browser reports one of four words for the whole machine
 * (`nominal`, `fair`, `serious`, `critical`); the window keeps the worst one
 * and the share of the observed time spent in `serious` or `critical`. Nothing
 * identifies the person: no process, no site, no timeline beyond the window.
 *
 * Support: Chromium 125 or later on desktop, secure contexts only. A page in
 * a cross-origin iframe needs `allow="compute-pressure"` (Permissions-Policy
 * `compute-pressure`). Without the API, or when `observe` is refused, the
 * group is inert and `cpuPressure` goes to `na`.
 */
import { isHidden, listen, type PressureObserverCtor, type PressureRecordLike } from "./env.ts";
import type { GroupInstaller, Installed } from "./types.ts";

type State = "nominal" | "fair" | "serious" | "critical";

const RANK: Readonly<Record<State, number>> = {
  nominal: 0,
  fair: 1,
  serious: 2,
  critical: 3,
};
/** Milliseconds between samples asked of the browser (it may clamp the value). */
const SAMPLE_INTERVAL_MS = 1_000;
const NAME = "cpuPressure";
const noop: Installed = { stop: () => undefined };

const isState = (value: unknown): value is State => typeof value === "string" && value in RANK;

/** Observes the CPU pressure; paused while the tab is hidden; removed by `stop`. */
export const installCpuPressure: GroupInstaller = (ctx) => {
  const { env, aggregator, guard, hooks } = ctx;
  const Observer = env.PressureObserver;
  if (!Observer || Observer.knownSources?.includes("cpu") === false) {
    ctx.markUnavailable(NAME);
    return noop;
  }

  const Ctor: PressureObserverCtor = Observer;
  let stopped = false;
  let observing = false;
  let current: State | undefined;
  let lastAt = env.perfNow();
  let worst: State | undefined;
  let observedMs = 0;
  let seriousMs = 0;
  let observer: InstanceType<PressureObserverCtor> | undefined;

  /** Charges the time since the last change to the state that was in force. */
  const account = (): void => {
    const now = env.perfNow();
    if (current !== undefined) {
      const spent = Math.max(0, now - lastAt);
      observedMs += spent;
      if (RANK[current] >= RANK.serious) seriousMs += spent;
      if (worst === undefined || RANK[current] > RANK[worst]) worst = current;
    }
    lastAt = now;
  };

  const onRecords = (records: PressureRecordLike[]): void => {
    guard(() => {
      if (stopped) return;
      account();
      for (const record of records) {
        if (record.source !== undefined && record.source !== "cpu") continue;
        // Only measures from the moment this run was allowed to collect.
        if (
          typeof record.time === "number" &&
          Number.isFinite(record.time) &&
          record.time < ctx.since
        ) {
          continue;
        }
        if (!isState(record.state)) continue;
        current = record.state;
        if (worst === undefined || RANK[current] > RANK[worst]) worst = current;
      }
    });
  };

  const fail = (): void => {
    // Refused (no permission policy, not supported here): inert from now on.
    if (stopped) return;
    ctx.markUnavailable(NAME);
    pause(true);
  };

  function pause(disconnect: boolean): void {
    if (observing || disconnect) {
      try {
        if (disconnect) observer?.disconnect();
        else observer?.unobserve("cpu");
      } catch {
        // Nothing to undo.
      }
    }
    if (current !== undefined) account();
    current = undefined;
    observing = false;
    if (disconnect) stopped = true;
  }

  function begin(): void {
    if (stopped || observing || isHidden(env)) return;
    try {
      observer ??= new Ctor(onRecords);
      const pending = observer.observe("cpu", {
        sampleInterval: SAMPLE_INTERVAL_MS,
      });
      observing = true;
      lastAt = env.perfNow();
      if (pending && typeof pending.then === "function") {
        pending.then(undefined, fail);
      }
    } catch {
      fail();
    }
  }

  const stopVisibility = listen(env.document, "visibilitychange", () => {
    if (stopped) return;
    if (isHidden(env)) pause(false);
    else begin();
  });
  hooks.cpuPressureNow = () => current;
  begin();

  return {
    stop() {
      stopVisibility();
      delete hooks.cpuPressureNow;
      try {
        observer?.disconnect();
      } catch {
        // Already gone.
      }
      stopped = true;
      observing = false;
      current = undefined;
    },
    beforeClose() {
      account();
      if (observedMs > 0 && worst !== undefined) {
        aggregator.setSnapshot({
          cpuPress: worst,
          cpuPressSer_pct: Math.round((seriousMs / observedMs) * 100),
        });
      }
      observedMs = 0;
      seriousMs = 0;
      worst = current;
    },
  };
};

/**
 * Correlation per call: around each captured `fetch` or XHR, splits the total
 * time into what the network and the server took (Server-Timing when the
 * server sends it, else first byte minus request start, less the RTT estimate)
 * and what the device took (end of download until the next painted frame,
 * with `performance.mark` and `measure`). Both feed `srv*` and `dev*`; the
 * verdict of the window comes from `classifyBottleneck` in the core, not here.
 */
import { afterNextPaint, finite, observeEntries, type PerfEntry } from "./env.ts";
import type { CallTiming, GroupInstaller } from "./types.ts";

const WAIT_FOR_ENTRY_MS = 5_000;
const MAX_PENDING = 40;
const SERVER_METRICS = ["total", "app", "srv", "server"];

type Pending = {
  call: CallTiming;
  /** `performance.now()` when the call finished. */
  endedAtPerf: number;
  timer: unknown;
};

/** Server time from `Server-Timing`, if the server sent a known metric. */
export function serverTimingMs(entry: PerfEntry): number | undefined {
  const metrics = entry["serverTiming"];
  if (!Array.isArray(metrics)) return undefined;
  for (const wanted of SERVER_METRICS) {
    const found = (metrics as Array<{ name?: string; duration?: number }>).find(
      (metric) => metric.name === wanted,
    );
    const duration = finite(found?.duration);
    if (duration !== undefined && duration >= 0) return duration;
  }
  return undefined;
}

/** Server time as seen from the browser: first byte minus request start, less the RTT estimate; `undefined` when the browser hides the times (cross-origin without permission). */
export function serverTimeFromTiming(
  entry: PerfEntry,
  rttMs: number | undefined,
): number | undefined {
  const fromHeader = serverTimingMs(entry);
  if (fromHeader !== undefined) return fromHeader;
  const requestStart = finite(entry["requestStart"]);
  const responseStart = finite(entry["responseStart"]);
  if (!requestStart || !responseStart || responseStart < requestStart) return undefined;
  return Math.max(0, responseStart - requestStart - (rttMs ?? 0));
}

/** Hooks the captured calls and the resource timing entries together. */
export const installCorrelation: GroupInstaller = (ctx) => {
  const { env, aggregator, guard, hooks } = ctx;
  const pending = new Map<string, Pending[]>();
  let count = 0;
  let sequence = 0;
  let stopped = false;
  const perf = env.performance;

  const drop = (item: Pending): void => {
    env.clearTimer(item.timer);
    const list = pending.get(item.call.url);
    if (!list) return;
    const index = list.indexOf(item);
    if (index >= 0) list.splice(index, 1);
    if (list.length === 0) pending.delete(item.call.url);
    count -= 1;
  };
  /** The entry carries the full address without the hash; the page may have asked with a relative one. */
  const fullUrl = (url: string): string => {
    try {
      const full = new URL(url, env.window?.location?.href);
      full.hash = "";
      return full.href;
    } catch {
      return url;
    }
  };
  // A copy: `drop` changes the map while the caller walks it.
  const allPending = (): Pending[] => Array.from(pending.values()).flat();
  const totalOf = (call: CallTiming): number => Math.max(0, call.endedAt - call.startedAt);

  const measureDevice = (responseEnd: number, paintedAt: number): number => {
    const id = `th-audit:call:${(sequence += 1)}`;
    let measured: number | undefined;
    try {
      perf?.mark?.(`${id}:end`);
      const entry = perf?.measure?.(id, {
        start: responseEnd,
        end: `${id}:end`,
      }) as PerfEntry | undefined;
      measured = finite(entry?.duration);
    } catch {
      measured = undefined;
    } finally {
      try {
        perf?.clearMarks?.(`${id}:end`);
        perf?.clearMeasures?.(id);
      } catch {
        // Nothing to clean.
      }
    }
    return Math.max(0, measured ?? paintedAt - responseEnd);
  };

  const settle = (item: Pending, entry: PerfEntry | undefined): void => {
    drop(item);
    const totalMs = totalOf(item.call);
    const responseEnd = finite(entry?.["responseEnd"]);
    const serverMs = entry
      ? serverTimeFromTiming(entry, finite(env.navigator?.connection?.rtt))
      : undefined;
    if (serverMs === undefined || !responseEnd || responseEnd <= 0) {
      aggregator.addApiCall({ totalMs });
      return;
    }
    afterNextPaint(env, (paintedAt) => {
      if (stopped) return;
      guard(() =>
        aggregator.addApiCall({
          totalMs,
          serverMs,
          deviceMs: measureDevice(responseEnd, paintedAt),
        }),
      );
    });
  };

  hooks.onCall = (captured) =>
    guard(() => {
      const call = { ...captured, url: fullUrl(captured.url) };
      if (count >= MAX_PENDING) {
        aggregator.addApiCall({ totalMs: totalOf(call) });
        return;
      }
      const item: Pending = {
        call,
        endedAtPerf: env.perfNow(),
        timer: env.setTimer(() => guard(() => settle(item, undefined)), WAIT_FOR_ENTRY_MS),
      };
      pending.set(call.url, [...(pending.get(call.url) ?? []), item]);
      count += 1;
    });

  // The resource timing entry of a fetch arrives after the call resolves.
  const stopObserver = observeEntries(
    env,
    "resource",
    (entries) =>
      guard(() => {
        for (const entry of entries) {
          const list = pending.get(fullUrl(String(entry.name ?? "")));
          const item = list?.[0];
          if (item) settle(item, entry);
        }
      }),
    { buffered: false },
  );

  return {
    stop() {
      stopped = true;
      stopObserver?.();
      for (const item of allPending()) drop(item);
      delete hooks.onCall;
    },
    beforeClose() {
      // Calls still waiting for their entry count with the total time only.
      for (const item of allPending()) {
        drop(item);
        aggregator.addApiCall({ totalMs: totalOf(item.call) });
      }
    },
  };
};

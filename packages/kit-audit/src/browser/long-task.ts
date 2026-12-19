/**
 * Long tasks (the main thread blocked), through `PerformanceObserver`.
 * Opt-in: recorded as `warn` with the duration only. Never throws; a host
 * without the `longtask` entry type records nothing.
 */
import type { AuditKind } from "../core/index.ts";
import type { BrowserLocale } from "./locale.ts";

/** Default minimum duration (ms) of a main-thread task to be recorded. */
export const DEFAULT_LONG_TASK_MS = 200;
/** Upper bound of lines per session: a stuck page must not fill the record. */
const MAX_LONG_TASKS = 50;

type LongTaskEntry = { duration: number };
type ObserverLike = { observe: (init: object) => void; disconnect: () => void };
type ObserverFactory = new (
  callback: (list: { getEntries: () => LongTaskEntry[] }) => void,
) => ObserverLike;

/** Options of `installLongTaskObserver`. */
export type LongTaskOptions = {
  /** Writes one line to the audit; receives only the task duration, never page data. */
  record: (kind: AuditKind, text: string) => void;
  /** Sentences used for the long-task line. */
  locale: BrowserLocale;
  /** Tasks shorter than this are ignored. Default: 200 ms. */
  thresholdMs?: number;
  /** The `PerformanceObserver` class. Default: the global one. */
  observer?: ObserverFactory & { supportedEntryTypes?: readonly string[] };
};

/** Starts recording main-thread tasks above the threshold as `warn` lines (at most 50 per session); returns the function that stops it. */
export function installLongTaskObserver(options: LongTaskOptions): () => void {
  try {
    const Observer =
      options.observer ??
      (
        globalThis as unknown as {
          PerformanceObserver?: LongTaskOptions["observer"];
        }
      ).PerformanceObserver;
    if (!Observer) return () => undefined;
    if (Observer.supportedEntryTypes?.includes("longtask") === false) {
      return () => undefined;
    }
    const threshold = options.thresholdMs ?? DEFAULT_LONG_TASK_MS;
    let recorded = 0;
    const observer = new Observer((list) => {
      try {
        for (const entry of list.getEntries()) {
          if (recorded >= MAX_LONG_TASKS) return;
          if (!(entry.duration >= threshold)) continue;
          recorded += 1;
          options.record("warn", options.locale.longTask(Math.round(entry.duration)));
        }
      } catch {
        // Auditing never throws into the page.
      }
    });
    observer.observe({ type: "longtask", buffered: true });
    return () => {
      try {
        observer.disconnect();
      } catch {
        // Nothing to undo.
      }
    };
  } catch {
    return () => undefined;
  }
}

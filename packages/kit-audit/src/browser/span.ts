/**
 * `audit.span(label, fn)`: runs `fn` and records when it started, when it
 * ended and how long it took. Works for sync and async functions; whatever
 * `fn` returns or throws reaches the caller untouched, and recording never
 * throws or delays it.
 */
import type { AuditKind } from "../core/index.ts";
import type { BrowserLocale } from "./locale.ts";

/** Options of `createSpan`. */
export type SpanOptions = {
  /** Writes one line to the audit. */
  record: (kind: AuditKind, text: string) => void;
  /** Sentences used for the start, end and failure lines. */
  locale: BrowserLocale;
  /** Clock in ms, used to measure the duration. */
  now: () => number;
  /** Called when a span ends (or fails) with its label and start time; used by the device health summary. Never receives data. */
  onSettled?: ((label: string, startedAt: number) => void) | undefined;
};

function isThenable(value: unknown): value is PromiseLike<unknown> {
  return (
    value !== null &&
    (typeof value === "object" || typeof value === "function") &&
    typeof (value as { then?: unknown }).then === "function"
  );
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error ?? "");
}

/** Creates the `span(label, fn)` function that records start, end and duration of `fn`. */
export function createSpan(options: SpanOptions) {
  const { locale } = options;
  const safeRecord = (kind: AuditKind, text: string) => {
    try {
      options.record(kind, text);
    } catch {
      // Auditing never bothers the caller.
    }
  };

  return function span<T>(label: string, fn: () => T): T {
    const startedAt = options.now();
    safeRecord("info", locale.spanStarted(label));
    const finish = () => options.now() - startedAt;
    const settled = () => {
      try {
        options.onSettled?.(label, startedAt);
      } catch {
        // Measuring never bothers the caller.
      }
    };
    const succeed = () => {
      safeRecord("info", locale.spanFinished(label, finish()));
      settled();
    };
    const fail = (error: unknown) => {
      safeRecord("error", locale.spanFailed(label, finish(), messageOf(error)));
      settled();
    };
    let result: T;
    try {
      result = fn();
    } catch (error) {
      fail(error);
      throw error;
    }
    if (isThenable(result)) {
      return Promise.resolve(result).then(
        (value) => {
          succeed();
          return value;
        },
        (error: unknown) => {
          fail(error);
          throw error;
        },
      ) as T;
    }
    succeed();
    return result;
  };
}

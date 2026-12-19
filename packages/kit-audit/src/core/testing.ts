/**
 * Helpers for testing code that uses the audit: a deterministic clock that
 * plugs into every `Partial<AuditTimers>` option, and a transport that
 * collects what was sent.
 */
import type { AuditBatch } from "./event.ts";
import type { AuditTimers } from "./timers.ts";
import type { AuditSendResult, AuditTransport } from "./transport.ts";

/** A deterministic clock: usable wherever `Partial<AuditTimers>` is accepted. */
export type FakeClock = AuditTimers & {
  /** Moves time forward, firing due timers in order, and lets promises settle. */
  advance: (ms: number) => Promise<void>;
  /** Number of timers scheduled and not yet fired or cancelled. */
  readonly pendingTimers: number;
};

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/**
 * Creates a fake clock whose time only moves with `advance`.
 *
 * @param start Initial time in epoch milliseconds. Default: 1000000.
 * @example
 * const clock = createFakeClock()
 * clock.setTimer(() => {}, 500)
 * await clock.advance(500) // the timer fires
 */
export function createFakeClock(start = 1_000_000): FakeClock {
  let time = start;
  let seq = 0;
  const timers = new Map<number, { at: number; run: () => void }>();
  return {
    now: () => time,
    setTimer: (run, ms) => {
      seq += 1;
      timers.set(seq, { at: time + ms, run });
      return seq;
    },
    clearTimer: (handle) => void timers.delete(handle as number),
    async advance(ms) {
      const target = time + ms;
      for (;;) {
        let nextId = -1;
        let nextAt = Infinity;
        for (const [id, timer] of timers) {
          if (timer.at <= target && timer.at < nextAt) {
            nextId = id;
            nextAt = timer.at;
          }
        }
        if (nextId < 0) break;
        const timer = timers.get(nextId)!;
        timers.delete(nextId);
        time = Math.max(time, timer.at);
        timer.run();
        await settle();
      }
      time = target;
      await settle();
    },
    get pendingTimers() {
      return timers.size;
    },
  };
}

/** A transport that stores what it receives instead of sending it. */
export type CollectingTransport = AuditTransport & {
  /** Deep copies of every batch received, in order. */
  readonly batches: AuditBatch[];
  /** Results are consumed in order; the last one repeats. Default: always ok. */
  respondWith: (...results: AuditSendResult[]) => void;
};

/**
 * Creates a transport that collects every batch in `batches` and answers
 * ok unless told otherwise with `respondWith`.
 *
 * @example
 * const transport = createCollectingTransport()
 * transport.respondWith({ ok: false, retry: true }, { ok: true })
 * // pass `transport` to createAuditRecorder, then inspect transport.batches
 */
export function createCollectingTransport(): CollectingTransport {
  const batches: AuditBatch[] = [];
  let results: AuditSendResult[] = [];
  return {
    batches,
    respondWith: (...next) => {
      results = next;
    },
    send: async (batch) => {
      batches.push(structuredClone(batch));
      return results.length > 1 ? results.shift()! : (results[0] ?? { ok: true });
    },
  };
}

// A cap on how much runs at once, with a bounded queue: password hashing is deliberately expensive in time and memory.
import { AuthError } from "./errors.ts";

export interface GatePolicy {
  /** How many run at once. */
  concurrency: number;
  /** How many may wait for a place. */
  maxWaiting: number;
  /** How long one waits before it is refused. */
  maxWaitMs: number;
}

/** `isPriority` waits in its own queue, served first: strangers filling the other one cannot keep it out. */
export type Gate = <T>(work: () => Promise<T>, isPriority?: boolean) => Promise<T>;

/** Refuses with `rate_limited` whoever finds its queue full or waits too long. */
export function createGate(policy: GatePolicy): Gate {
  let running = 0;
  const ahead: (() => void)[] = [];
  const behind: (() => void)[] = [];
  const busy = () => new AuthError("rate_limited", { retryAfterSeconds: 1 });

  async function enter(waiting: (() => void)[]): Promise<void> {
    if (running < policy.concurrency) {
      running += 1;
      return;
    }
    if (waiting.length >= policy.maxWaiting) throw busy();
    await new Promise<void>((resolve, reject) => {
      const admit = () => {
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(() => {
        waiting.splice(waiting.indexOf(admit), 1);
        reject(busy());
      }, policy.maxWaitMs);
      waiting.push(admit);
    });
  }

  return async (work, isPriority) => {
    await enter(isPriority ? ahead : behind);
    try {
      return await work();
    } finally {
      // The place passes straight to the next in line, so a newcomer cannot take it first.
      const next = ahead.shift() ?? behind.shift();
      if (next) next();
      else running -= 1;
    }
  };
}

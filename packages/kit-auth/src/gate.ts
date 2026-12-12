// A cap on how much runs at once, with a bounded queue: password hashing is deliberately expensive in time and memory.
import { AuthError } from "./errors.ts";

export interface GatePolicy {
  /** How many run at once. */
  concurrency: number;
  /** How many may wait for a place. */
  maxWaiting: number;
  /** How many of the waiting places one site (IPv4 address or IPv6 /48) of strangers may hold. */
  maxPerSite: number;
  /** How long one waits before it is refused. */
  maxWaitMs: number;
}

export interface GatePlace {
  /** Waits in a queue of its own, served first: strangers filling the other one cannot keep it out. */
  isPriority?: boolean;
  /** Who is waiting, so that a burst from one place cannot take every waiting place. */
  site?: string;
}

export type Gate = <T>(work: () => Promise<T>, place?: GatePlace) => Promise<T>;

/** Refuses with `rate_limited` whoever finds no waiting place or waits too long. */
export function createGate(policy: GatePolicy): Gate {
  let running = 0;
  const ahead: (() => void)[] = [];
  const behind: (() => void)[] = [];
  const heldBySite = new Map<string, number>();
  const busy = () => new AuthError("rate_limited", { retryAfterSeconds: 1 });

  const count = (site: string, change: number) => {
    const held = (heldBySite.get(site) ?? 0) + change;
    if (held > 0) heldBySite.set(site, held);
    else heldBySite.delete(site);
  };

  async function enter({ isPriority, site }: GatePlace): Promise<void> {
    if (running < policy.concurrency) {
      running += 1;
      return;
    }
    const waiting = isPriority ? ahead : behind;
    const stranger = isPriority ? undefined : site;
    if (waiting.length >= policy.maxWaiting) throw busy();
    if (stranger !== undefined) {
      if ((heldBySite.get(stranger) ?? 0) >= policy.maxPerSite) throw busy();
      count(stranger, 1);
    }
    try {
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
    } finally {
      if (stranger !== undefined) count(stranger, -1);
    }
  }

  return async (work, place = {}) => {
    await enter(place);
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

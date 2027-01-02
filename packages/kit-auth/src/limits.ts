import type { AttemptQuota } from "./types.ts";

/** Requests already accepted inside the window, as a store counts them. */
export interface AttemptCounts {
  byEmailFromNetwork: number;
  byNetwork: number;
  bySite: number;
  byEmailFromSite: number;
  byEmail: number;
}

/** Whether one more request fits: the one decision every store shares. */
export const isWithinQuota = (counts: AttemptCounts, quota: AttemptQuota): boolean =>
  counts.byEmailFromNetwork < quota.maxPerEmailFromNetwork &&
  counts.byNetwork < quota.maxPerNetwork &&
  counts.bySite < quota.maxPerSite &&
  (counts.byEmailFromSite === 0 || counts.byEmail < quota.maxPerEmailForRepeats) &&
  counts.byEmail < quota.maxPerEmail;

/**
 * Failures of each key inside a sliding window, in the memory of one process: a restart gives a fresh start, which nobody outside
 * can cause. Nothing that still counts is ever forgotten, and keys whose failures are all past are dropped as new ones arrive: the
 * memory holds what failed inside the window, so the caller bounds how much may fail in it.
 */
export function createFailureLimiter(policy: { max: number; windowMs: number; now: () => number }) {
  const { max, windowMs, now } = policy;
  const failedAt = new Map<string, number[]>();
  const recent = (key: string): number[] => {
    const since = now() - windowMs;
    return failedAt.get(key)?.filter((at) => at > since) ?? [];
  };
  return {
    get size(): number {
      return failedAt.size;
    },
    /** Seconds `key` still has to wait, 0 when it may try. */
    waitSeconds(key: string): number {
      const kept = recent(key);
      const oldest = kept[0];
      return oldest === undefined || kept.length < max
        ? 0
        : Math.max(1, Math.ceil((oldest + windowMs - now()) / 1000));
    },
    fail(key: string): void {
      const kept = recent(key);
      // Set again at the end, so that the map goes from the key that failed longest ago to the latest.
      failedAt.delete(key);
      failedAt.set(key, [...kept, now()]);
      const since = now() - windowMs;
      for (const [known, times] of failedAt) {
        if ((times.at(-1) as number) > since) break;
        failedAt.delete(known);
      }
    },
    clear(key: string): void {
      failedAt.delete(key);
    },
  };
}

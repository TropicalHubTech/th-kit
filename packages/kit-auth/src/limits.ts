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
 * can cause. Never more than `maxKeys` keys: past that, the one that failed longest ago is forgotten.
 */
export function createFailureLimiter(policy: {
  max: number;
  windowMs: number;
  maxKeys: number;
  now: () => number;
}) {
  const { max, windowMs, maxKeys, now } = policy;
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
      // Set again at the end, so that the first key of the map is the one that failed longest ago.
      failedAt.delete(key);
      failedAt.set(key, [...kept, now()]);
      if (failedAt.size > maxKeys) failedAt.delete(failedAt.keys().next().value as string);
    },
    clear(key: string): void {
      failedAt.delete(key);
    },
  };
}

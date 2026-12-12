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

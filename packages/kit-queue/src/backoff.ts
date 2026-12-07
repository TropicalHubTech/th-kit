import type { BackoffPolicy } from "./types.ts";

/**
 * Exponential backoff with "equal jitter": half the delay is fixed, half random, so a burst of failures (a provider outage)
 * does not come back as one synchronized wave. `attempt` is the attempt that just failed (1-based).
 */
export function computeBackoffMs(
  attempt: number,
  policy: BackoffPolicy,
  random: () => number = Math.random,
): number {
  const exponential = Math.min(policy.maxMs, policy.baseMs * 2 ** Math.max(attempt - 1, 0));
  return Math.round(exponential / 2 + random() * (exponential / 2));
}

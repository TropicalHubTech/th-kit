/** Injectable time: tests drive a fake clock, adapters use the real one. */
export type AuditTimers = {
  /** Current time in epoch milliseconds. Default: `Date.now`. */
  now: () => number;
  /** Schedules `run` after `ms` and returns an opaque handle. Default: `setTimeout`. */
  setTimer: (run: () => void, ms: number) => unknown;
  /** Cancels a handle returned by `setTimer`. Default: `clearTimeout`. */
  clearTimer: (handle: unknown) => void;
};

/**
 * Creates timers backed by the real clock (`Date.now`, `setTimeout`, `clearTimeout`).
 *
 * @example
 * const timers = createSystemTimers()
 * const handle = timers.setTimer(() => {}, 1_000)
 * timers.clearTimer(handle)
 */
export function createSystemTimers(): AuditTimers {
  return {
    now: () => Date.now(),
    setTimer: (run, ms) => setTimeout(run, ms) as unknown,
    clearTimer: (handle) => clearTimeout(handle),
  };
}

/** Returns complete timers: the given functions win and the system ones fill the gaps. */
export function resolveTimers(partial: Partial<AuditTimers> = {}): AuditTimers {
  return { ...createSystemTimers(), ...partial };
}

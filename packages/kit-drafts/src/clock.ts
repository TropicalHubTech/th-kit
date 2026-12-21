/** The clock and the timers the store and the queue use, so a test moves them by hand (`createFakeClock`, in `/testing`). */
export interface Clock {
  /** The instant now, as ISO 8601 text. */
  now(): string;
  /** Runs `run` once after `ms`. Answers how to cancel it. */
  schedule(run: () => void, ms: number): () => void;
}

export const systemClock: Clock = {
  now: () => new Date().toISOString(),
  schedule(run, ms) {
    const timer = setTimeout(run, ms);
    return () => clearTimeout(timer);
  },
};

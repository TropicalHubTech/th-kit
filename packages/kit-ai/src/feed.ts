// Carrying a text that changes many times a second to somewhere slower (a database row, a socket): at most one write at a
// time and one per interval, always of the newest text; one that does not change is said again now and then so that whoever
// reads it can tell its writer is alive.

export interface TextFeedOptions {
  /** Keeps the text; nothing is called again until the last call is over. */
  write(text: string): Promise<unknown> | unknown;
  /** Least time between the start of two writes. Default 150 ms. */
  intervalMs?: number | undefined;
  /** Writes the text again after this long without a change, so its age says how long ago it was last confirmed. */
  refreshMs?: number | undefined;
  /** A write that fails is not repeated; the next text is written as usual. */
  onError?: ((error: unknown) => void) | undefined;
  /** The clock; the system's unless a test brings its own. */
  now?: (() => number) | undefined;
  /** Where the waiting is done; the system's timers unless a test brings its own. */
  timers?: { set(run: () => void, ms: number): unknown; clear(handle: unknown): void } | undefined;
}

export interface TextFeed {
  /** The text as it is now; an empty string takes it back. */
  push(text: string): void;
  /** The text last pushed, whether or not it reached its store yet. */
  latest(): string;
  /** Stops for good: waits for the write in flight and writes nothing after it. */
  close(): Promise<void>;
}

export function createTextFeed(options: TextFeedOptions): TextFeed {
  const intervalMs = options.intervalMs ?? 150;
  const refreshMs = options.refreshMs ?? 0;
  const now = options.now ?? Date.now;
  const timers = options.timers ?? {
    set: (run: () => void, ms: number) => setTimeout(run, ms),
    clear: (handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>),
  };
  let wanted = "";
  let kept = "";
  let keptAt = -Infinity;
  let isClosed = false;
  let flight: Promise<unknown> | null = null;
  let timer: unknown = null;
  let isTimerSet = false;

  const isDue = () =>
    wanted !== kept
      ? now() - keptAt >= intervalMs
      : refreshMs > 0 && wanted !== "" && now() - keptAt >= refreshMs;

  /** The write as a promise, whether it is a plain function or an async one, and whether it throws or rejects. */
  function written(text: string): Promise<unknown> {
    try {
      return Promise.resolve(options.write(text));
    } catch (error) {
      return Promise.reject(error);
    }
  }

  function flush(): void {
    timer = null;
    isTimerSet = false;
    if (isClosed || flight) return;
    if (!isDue()) return arm();
    const text = wanted;
    keptAt = now();
    kept = text;
    flight = written(text)
      .catch((error: unknown) => options.onError?.(error))
      .finally(() => {
        flight = null;
        arm();
      });
  }

  /** The next write is made when it is due, if the text asks for one. */
  function arm(): void {
    if (isClosed || flight) return;
    // A text that changed is not made to wait for the slower refresh that was set for one that did not.
    if (isTimerSet) timers.clear(timer);
    isTimerSet = false;
    const wait =
      wanted !== kept
        ? intervalMs - (now() - keptAt)
        : refreshMs > 0 && wanted !== ""
          ? refreshMs - (now() - keptAt)
          : null;
    if (wait === null) return;
    if (wait <= 0) flush();
    else {
      timer = timers.set(flush, wait);
      isTimerSet = true;
    }
  }

  return {
    push(text) {
      if (isClosed) return;
      wanted = text;
      arm();
    },
    latest: () => wanted,
    async close() {
      isClosed = true;
      if (isTimerSet) timers.clear(timer);
      isTimerSet = false;
      await flight;
    },
  };
}

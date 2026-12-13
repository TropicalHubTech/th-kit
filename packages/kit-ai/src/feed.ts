// Carrying a text that changes many times a second to somewhere slower (a database row, a socket): at most one write at a
// time and one per interval, always of the newest text.

export interface TextFeedOptions {
  write(text: string): Promise<unknown> | unknown;
  /** Least time between the start of two writes. Default 150 ms. */
  intervalMs?: number;
  /** Writes the text again after this long without a change, so a reader can tell a live writer from a dead one. */
  refreshMs?: number;
  /** A write that fails is not repeated; the next text is written as usual. */
  onError?: (error: unknown) => void;
}

export interface TextFeed {
  /** The text as it is now; an empty string takes it back. */
  push(text: string): void;
  /** Stops writing: what was not written yet is dropped, and the write under way is waited for. */
  close(): Promise<void>;
}

export function createTextFeed(options: TextFeedOptions): TextFeed {
  const intervalMs = options.intervalMs ?? 150;
  let latest = "";
  let written = "";
  let lastStart = 0;
  let writing: Promise<void> | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let refresh: ReturnType<typeof setTimeout> | null = null;
  let isClosed = false;

  const clear = () => {
    if (timer) clearTimeout(timer);
    if (refresh) clearTimeout(refresh);
    timer = null;
    refresh = null;
  };

  const write = () => {
    clear();
    const text = latest;
    lastStart = Date.now();
    writing = (async () => {
      try {
        await options.write(text);
      } catch (error) {
        options.onError?.(error);
      }
    })().then(() => {
      written = text;
      writing = null;
      schedule();
    });
  };

  const schedule = () => {
    if (isClosed || writing || timer) return;
    if (latest !== written) {
      const wait = lastStart + intervalMs - Date.now();
      if (wait <= 0) write();
      else timer = setTimeout(write, wait);
    } else if (options.refreshMs && latest !== "" && !refresh)
      refresh = setTimeout(write, options.refreshMs);
  };

  return {
    push(text) {
      if (isClosed || text === latest) return;
      latest = text;
      if (refresh) clearTimeout(refresh);
      refresh = null;
      schedule();
    },
    async close() {
      isClosed = true;
      clear();
      await writing;
    },
  };
}

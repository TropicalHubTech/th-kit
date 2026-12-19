// A short memory of positive answers, and the joining of identical questions asked at the same time. It holds only what Slack
// confirmed ("this person is in this conversation") and never what it denied or could not answer, so a mistake is never remembered.

export interface ExpiringCache<T> {
  /**
   * The remembered value when it is younger than the lifetime; otherwise `load()`, which every caller asking the same thing at the
   * same moment shares. The value is remembered only when `keep` says it is a confirmed one.
   */
  get(
    channelId: string,
    connectionId: string,
    load: () => Promise<T>,
    keep: (value: T) => boolean,
  ): Promise<T>;
  /** Forgets what is known about a conversation: for the given connections, or for everybody when none is named. */
  forget(channelId: string, connectionIds?: readonly string[]): void;
}

export function createExpiringCache<T>(options: {
  /** How long a confirmed answer is trusted. 0: nothing is remembered (identical simultaneous questions are still joined). */
  ttlMs: number;
  now: () => number;
  /** Entries kept at most. Default 20000. */
  max?: number;
}): ExpiringCache<T> {
  const max = options.max ?? 20_000;
  const entries = new Map<string, Map<string, { value: T; at: number }>>();
  const asking = new Map<string, Promise<T>>();
  // Bumped when a conversation is forgotten: an answer that was asked for before that is not remembered afterwards.
  const generations = new Map<string, number>();
  let size = 0;
  const trim = () => {
    while (size > max) {
      const oldestChannel = entries.keys().next();
      if (oldestChannel.done) break;
      size -= entries.get(oldestChannel.value)?.size ?? 0;
      entries.delete(oldestChannel.value);
    }
  };
  return {
    async get(channelId, connectionId, load, keep) {
      const found = entries.get(channelId)?.get(connectionId);
      if (found && options.now() - found.at < options.ttlMs) return found.value;
      const key = `${channelId}|${connectionId}`;
      const running = asking.get(key);
      if (running) return running;
      const generation = generations.get(channelId) ?? 0;
      const started = (async () => {
        const value = await load();
        if (options.ttlMs > 0 && keep(value) && (generations.get(channelId) ?? 0) === generation) {
          let forChannel = entries.get(channelId);
          if (!forChannel) entries.set(channelId, (forChannel = new Map()));
          if (!forChannel.has(connectionId)) size += 1;
          forChannel.set(connectionId, { value, at: options.now() });
          trim();
        }
        return value;
      })().finally(() => {
        if (asking.get(key) === started) asking.delete(key);
      });
      asking.set(key, started);
      return started;
    },
    forget(channelId, connectionIds) {
      generations.set(channelId, (generations.get(channelId) ?? 0) + 1);
      for (const key of asking.keys()) if (key.startsWith(`${channelId}|`)) asking.delete(key);
      const forChannel = entries.get(channelId);
      if (!forChannel) return;
      if (connectionIds === undefined) {
        size -= forChannel.size;
        entries.delete(channelId);
        return;
      }
      for (const id of connectionIds) if (forChannel.delete(id)) size -= 1;
      if (forChannel.size === 0) entries.delete(channelId);
    },
  };
}

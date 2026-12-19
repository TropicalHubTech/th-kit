// The outbox: whoever changes state writes the event here in the same transaction, so delivery never depends on a process being
// up at that instant. The hub reads from it; it never writes. `createMemoryOutbox` (tests, development, benchmarks) and the
// Postgres one (`@tropicalhub/kit-realtime/postgres`) implement the same interface.

export interface OutboxRow {
  /** Decimal string (a bigint does not fit a JSON number). */
  id: string;
  channel: string;
  event: string;
  payload: unknown;
  /** ISO UTC. */
  createdAt: string;
}

export interface NewEvent {
  channel: string;
  event: string;
  payload?: unknown;
}

/** Cannot be a declared channel: a prefix has no whitespace. The hub acts on it and never sends it to anyone. */
export const ACCESS_CHANGED_CHANNEL = " access-changed";

/**
 * The event that says what these people may hear has changed. Write it in the transaction of the change, like any other event
 * (`appendEvent(tx, accessChanged([personId]))`): every hub then closes their connections, and they come back at once, authenticated
 * and authorised again on each channel, with nothing missed on the ones they keep.
 */
export const accessChanged = (userIds: readonly (string | number)[]): NewEvent => ({
  channel: ACCESS_CHANGED_CHANNEL,
  event: "access.changed",
  payload: { userIds: userIds.map(String) },
});

export interface Outbox {
  /** Writes an event (autocommit). In Postgres, services write inside their own transaction with `appendEvent` instead. */
  append(event: NewEvent): Promise<OutboxRow>;
  /** One row by its exact id (the push path reads by id so an id that committed late is not skipped). */
  readById(id: string): Promise<OutboxRow | null>;
  /** Rows of the last `windowSeconds`, oldest first, capped: the safety net behind the push path. `after` is the last id of the page before. */
  readRecent(windowSeconds: number, after?: string): Promise<OutboxRow[]>;
  /**
   * Highest id handed out, and the lowest and the highest that are committed and still kept. Without `newest` the hub takes `latest`
   * for it, and who loses the connection during somebody's transaction may miss its event.
   */
  position(): Promise<{ latest: string; oldest: string | null; newest?: string | null }>;
  /** Rows of one channel after an id, oldest first, at most `limit`. */
  readChannelAfter(channel: string, after: string, limit: number): Promise<OutboxRow[]>;
  /** Push path: calls `onNotify(id)` when a row commits. Absent: the sweep alone delivers. */
  listen?(onNotify: (id: string) => void): Promise<{ unlisten(): Promise<void> | void }>;
  /** Deletes rows older than this many seconds; returns how many. */
  trim(olderThanSeconds: number): Promise<number>;
}

export interface MemoryOutbox extends Outbox {
  readonly rows: readonly OutboxRow[];
}

export function createMemoryOutbox(options: { now?: () => number } = {}): MemoryOutbox {
  const now = options.now ?? Date.now;
  let rows: OutboxRow[] = [];
  let next = 1;
  const listeners = new Set<(id: string) => void>();
  const times = new Map<string, number>();
  return {
    get rows() {
      return rows;
    },
    async append(event) {
      const at = now();
      const row: OutboxRow = {
        id: String(next++),
        channel: event.channel,
        event: event.event,
        payload: event.payload ?? {},
        createdAt: new Date(at).toISOString(),
      };
      rows.push(row);
      times.set(row.id, at);
      for (const listener of listeners) queueMicrotask(() => listener(row.id));
      return row;
    },
    async readById(id) {
      return rows.find((row) => row.id === id) ?? null;
    },
    async readRecent(windowSeconds, after = "0") {
      const since = now() - windowSeconds * 1000;
      const from = BigInt(after);
      return rows
        .filter((row) => (times.get(row.id) ?? 0) > since && BigInt(row.id) > from)
        .slice(0, 1000);
    },
    async position() {
      return {
        latest: String(next - 1),
        oldest: rows[0]?.id ?? null,
        newest: rows.at(-1)?.id ?? null,
      };
    },
    async readChannelAfter(channel, after, limit) {
      const from = BigInt(after);
      return rows.filter((row) => row.channel === channel && BigInt(row.id) > from).slice(0, limit);
    },
    async listen(onNotify) {
      listeners.add(onNotify);
      return { unlisten: () => void listeners.delete(onNotify) };
    },
    async trim(olderThanSeconds) {
      const cutoff = now() - olderThanSeconds * 1000;
      const before = rows.length;
      rows = rows.filter((row) => (times.get(row.id) ?? 0) >= cutoff);
      return before - rows.length;
    },
  };
}

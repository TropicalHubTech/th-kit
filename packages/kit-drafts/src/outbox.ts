/** One call to the API as the form made it, with the id that was born in the browser: sent again, it is the same send. */
export interface OutboxRequest {
  method: "POST" | "PUT" | "PATCH" | "DELETE";
  path: string;
  body: unknown;
  /**
   * The same on every attempt of this request, so a server that took it and lost the answer knows it again. The queue gives one when
   * there is none (the id of the entry and the place of the request), and `httpSend` sends it as the `Idempotency-Key` header.
   */
  idempotencyKey?: string;
}

/**
 * Throw it from the send of a form when the server could not be reached: `useFormDraft` takes the requests that did not go, queues
 * them and the form stays as it is.
 */
export class SendUnreachedError extends Error {
  override name = "SendUnreachedError";
  constructor(readonly requests: OutboxRequest[]) {
    super("the server could not be reached");
  }
}

/** A send that did not reach the server, waiting for the connection. */
export interface OutboxEntry {
  id: string;
  /** The draft it came from: it goes when this is taken, and the refusal lands on it. */
  draftKey: string;
  /** What the person sees in the queue: "Invoice March". */
  label: string;
  /** The page it was written on, to go back to it. */
  place: string;
  requests: OutboxRequest[];
  /** How many of `requests` the server already took: a send cut in the middle goes on from there. */
  sentCount: number;
  queuedAt: string;
  /** A change keeps the draft after it goes, for the form to compare with the record; what creates leaves nothing behind. */
  keepsDraft: boolean;
}

export type SendResult =
  | { outcome: "taken" }
  | { outcome: "unreached" }
  | { outcome: "refused"; code: string; fields: Record<string, string> };

export interface OutboxStorage {
  readAll(): Promise<OutboxEntry[]>;
  write(entry: OutboxEntry): Promise<void>;
  remove(id: string): Promise<void>;
  clear(): Promise<void>;
}

export interface OutboxOptions {
  storage: OutboxStorage;
  send: (request: OutboxRequest) => Promise<SendResult>;
  /** Only one page at a time sends: another tab of the same browser waits and finds the queue already sent. */
  exclusively?: (run: () => Promise<void>) => Promise<void>;
  onTaken?: (entry: OutboxEntry) => void;
  onRefused?: (
    entry: OutboxEntry,
    refusal: { code: string; fields: Record<string, string> },
  ) => void;
}

type Listener = () => void;

/**
 * What waits for the connection, in the order it was sent. One draft has one entry at most: sending again replaces it. Each entry goes
 * once; what the server refuses leaves the queue and goes back to its draft, with the reason.
 */
export function createOutbox(options: OutboxOptions) {
  const { storage, send } = options;
  const exclusively = options.exclusively ?? ((run) => run());
  let entries: readonly OutboxEntry[] = [];
  let sendingId: string | null = null;
  let flushing: Promise<void> | null = null;
  /** Taken, refused, replaced or given up in this page: whatever still holds one of these must not send it or write it back. */
  const gone = new Set<string>();
  /** Kept only by the page: the browser could not store them. */
  const unsaved = new Map<string, OutboxEntry>();
  /** How far each entry got in this page, also when the browser could not store it. */
  const sentCounts = new Map<string, number>();
  /** Grows with what a reading that already started cannot have seen. */
  let version = 0;
  const listeners = new Set<Listener>();
  const notify = () => {
    for (const listener of listeners) listener();
  };
  const set = (next: readonly OutboxEntry[]) => {
    entries = next;
    notify();
  };
  const read = async (): Promise<OutboxEntry[]> => {
    const at = version;
    const kept = await storage.readAll().catch(() => entries);
    if (at !== version) return read();
    return [...kept.filter(({ id }) => !unsaved.has(id)), ...unsaved.values()]
      .filter(({ id }) => !gone.has(id))
      .map((entry) => ({
        ...entry,
        sentCount: Math.max(entry.sentCount, sentCounts.get(entry.id) ?? 0),
      }))
      .toSorted((one, other) => one.queuedAt.localeCompare(other.queuedAt));
  };

  async function sendAll(): Promise<void> {
    // Another tab may have sent some while this one waited for its turn.
    set(await read());
    for (const entry of entries) {
      if (gone.has(entry.id)) continue;
      let { sentCount } = entry;
      sendingId = entry.id;
      notify();
      try {
        for (const [index, request] of entry.requests.entries()) {
          if (index < entry.sentCount) continue;
          const result = await send({
            ...request,
            idempotencyKey: request.idempotencyKey ?? `${entry.id}:${index}`,
          });
          if (result.outcome === "unreached") return;
          // Given up or replaced on the way: nobody waits for this answer, and the rest does not go.
          if (gone.has(entry.id)) break;
          if (result.outcome === "refused") {
            gone.add(entry.id);
            await storage.remove(entry.id).catch(() => undefined);
            set(entries.filter(({ id }) => id !== entry.id));
            options.onRefused?.(entry, { code: result.code, fields: result.fields });
            break;
          }
          sentCount += 1;
          sentCounts.set(entry.id, sentCount);
          await storage.write({ ...entry, sentCount }).catch(() => undefined);
        }
        if (sentCount === entry.requests.length && !gone.has(entry.id)) {
          gone.add(entry.id);
          await storage.remove(entry.id).catch(() => undefined);
          set(entries.filter(({ id }) => id !== entry.id));
          options.onTaken?.(entry);
        }
      } finally {
        sendingId = null;
        notify();
      }
    }
  }

  return {
    async load(): Promise<void> {
      set(await read());
    },

    /** Replaces what waited for the same draft: the last send is the one the person meant. */
    async add(entry: OutboxEntry): Promise<void> {
      const replace = () => {
        const replaced = entries.filter(
          ({ id, draftKey }) => draftKey === entry.draftKey && id !== entry.id,
        );
        for (const { id } of replaced) gone.add(id);
        return replaced;
      };
      gone.delete(entry.id);
      const replaced = replace();
      // Written before the other is taken away: a page closed in between loses neither.
      try {
        await storage.write(entry);
        unsaved.delete(entry.id);
      } catch {
        unsaved.set(entry.id, entry);
      }
      version += 1;
      // Again: another send of the same draft may have been added while this one was written.
      replaced.push(...replace());
      set([...entries.filter(({ draftKey }) => draftKey !== entry.draftKey), entry]);
      for (const { id } of replaced) await storage.remove(id).catch(() => undefined);
    },

    /** Sends everything that waits, one at a time, and stops at the first that does not reach the server. */
    flush(): Promise<void> {
      flushing ??= exclusively(sendAll).finally(() => {
        flushing = null;
      });
      return flushing;
    },

    /** The person gave it up: the draft stays as it was. */
    async discard(draftKey: string): Promise<void> {
      const given = entries.filter((entry) => entry.draftKey === draftKey);
      for (const { id } of given) gone.add(id);
      for (const { id } of given) await storage.remove(id).catch(() => undefined);
      set(entries.filter((entry) => entry.draftKey !== draftKey));
    },

    entries: (): readonly OutboxEntry[] => entries,
    sendingId: () => sendingId,
    isWaiting: (draftKey: string): boolean => entries.some((entry) => entry.draftKey === draftKey),

    async clear(): Promise<void> {
      for (const { id } of entries) gone.add(id);
      await storage.clear();
      version += 1;
      set([]);
    },

    subscribe(listener: Listener): () => void {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

export type Outbox = ReturnType<typeof createOutbox>;

// What the tabs of one browser do together: one of them sends the queue at a time, and the others hear that it changed.

/** Runs `run` while no other tab runs one with the same name. The queue takes it as `exclusively`. */
export type Exclusively = (run: () => Promise<void>) => Promise<void>;

export interface TabLockOptions {
  /** Default: the page's `navigator.locks`. Null forces the reserve. */
  locks?: Pick<LockManager, "request"> | null;
  /** Where the reserve keeps its lease. Default: the page's `localStorage`. Null: no reserve, nothing is coordinated. */
  storage?: Pick<Storage, "getItem" | "setItem" | "removeItem"> | null;
  /** How long the reserve lease lasts without being renewed, so a closed tab does not hold it. Default 10 s. */
  leaseMs?: number;
  /** How long the reserve waits for another tab before it gives up this turn. Default 30 s. */
  waitMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

const pageStorage = (): TabLockOptions["storage"] => {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
};

/**
 * One lock across the tabs of a browser. Web Locks when the browser has them: the waiting tab runs after the other, finds the queue
 * already sent and sends nothing. Without them, a lease in `localStorage` that the holder renews; a tab that waits too long gives up
 * the turn and the next retry sends. Without either, it only runs.
 */
export function createTabLock(name: string, options: TabLockOptions = {}): Exclusively {
  const locks =
    options.locks === undefined
      ? typeof navigator === "undefined"
        ? null
        : (navigator.locks ?? null)
      : options.locks;
  if (locks)
    return async (run) => {
      await locks.request(name, run);
    };

  const storage = options.storage === undefined ? pageStorage() : options.storage;
  if (!storage) return (run) => run();
  const leaseMs = options.leaseMs ?? 10_000;
  const waitMs = options.waitMs ?? 30_000;
  const now = options.now ?? Date.now;
  const sleep =
    options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const key = `${name}:lock`;
  const read = (): { token: string; until: number } | null => {
    try {
      return JSON.parse(storage.getItem(key) ?? "null") as { token: string; until: number } | null;
    } catch {
      return null;
    }
  };
  const lease = (token: string) =>
    storage.setItem(key, JSON.stringify({ token, until: now() + leaseMs }));

  return async (run) => {
    const token = crypto.randomUUID();
    const giveUpAt = now() + waitMs;
    for (;;) {
      const holder = read();
      if (!holder || holder.until <= now() || holder.token === token) {
        lease(token);
        // Two tabs may write at the same moment: the one whose token is left after a pause holds it.
        await sleep(0);
        if (read()?.token === token) break;
      }
      if (now() >= giveUpAt) return;
      await sleep(100);
    }
    const renew = setInterval(() => lease(token), leaseMs / 3);
    try {
      await run();
    } finally {
      clearInterval(renew);
      if (read()?.token === token) storage.removeItem(key);
    }
  };
}

/** Tells the other tabs that something changed, and hears when they do. Never delivers to the tab that posted. */
export interface TabChannel {
  post(): void;
  subscribe(listener: () => void): () => void;
  close(): void;
}

export interface TabChannelOptions {
  /** Default: the page's `BroadcastChannel`. Null forces the reserve. */
  broadcast?: typeof BroadcastChannel | null;
  /** The reserve is a write to `localStorage`, which the other tabs hear as a `storage` event. */
  storage?: Pick<Storage, "setItem"> | null;
  /** Where the `storage` events arrive. Default: the page's `window`. */
  target?: Pick<EventTarget, "addEventListener" | "removeEventListener"> | null;
}

/** A channel of the browser by name: `BroadcastChannel`, or `storage` events where there is none, or nothing where there is neither. */
export function createTabChannel(name: string, options: TabChannelOptions = {}): TabChannel {
  const listeners = new Set<() => void>();
  const tell = () => {
    for (const listener of listeners) listener();
  };
  const Broadcast =
    options.broadcast === undefined
      ? typeof BroadcastChannel === "undefined"
        ? null
        : BroadcastChannel
      : options.broadcast;
  if (Broadcast) {
    const channel = new Broadcast(name);
    channel.onmessage = tell;
    return {
      post: () => channel.postMessage(Date.now()),
      subscribe(listener) {
        listeners.add(listener);
        return () => void listeners.delete(listener);
      },
      close: () => channel.close(),
    };
  }
  const storage = options.storage === undefined ? pageStorage() : options.storage;
  const target =
    options.target === undefined ? (typeof window === "undefined" ? null : window) : options.target;
  const onStorage = (event: Event) => {
    if ((event as StorageEvent).key === `${name}:changed`) tell();
  };
  target?.addEventListener("storage", onStorage);
  return {
    post: () => storage?.setItem(`${name}:changed`, `${Date.now()}:${Math.random()}`),
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    close: () => target?.removeEventListener("storage", onStorage),
  };
}

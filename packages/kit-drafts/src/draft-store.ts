import { type Clock, systemClock } from "./clock.ts";
import { isSameValue } from "./fields.ts";
import type { Draft, FieldValues } from "./protocol.ts";
import { isExpired } from "./reconcile.ts";

/** Where a draft is right now, as the sign beside the form says it. */
export type DraftState = "saving" | "device" | "account";

/** What the server said when a send that waited for the connection got there. */
export interface DraftRefusal {
  code: string;
  fields: Record<string, string>;
}

/** A draft as this browser keeps it. */
export interface KeptDraft extends Draft {
  /** Sent or given up: kept as a mark until the account hears of it, so an older copy there does not come back. */
  isRemoved: boolean;
  /** The account has this very version. */
  isSynced: boolean;
  /**
   * When the account says this version was written: a browser whose clock is ahead writes in the future, and the account brings that
   * back to its own time. While `isSynced`, what another browser writes is compared with this.
   */
  accountSavedAt?: string;
  refusal: DraftRefusal | null;
}

/** The browser's side: IndexedDB in the app, a map in tests. */
export interface DraftStorage {
  readAll(): Promise<KeptDraft[]>;
  write(draft: KeptDraft): Promise<void>;
  remove(key: string): Promise<void>;
  clear(): Promise<void>;
}

/**
 * What `put` of a `DraftAccount` throws when the account will never take this draft as it is (too big, not a draft): it stays in the
 * browser, the others go on, and it is only told again after it changes. Any other error means "not now" and stops the round.
 */
export class DraftRefusedError extends Error {
  override name = "DraftRefusedError";
}

/** The account's side: the drafts route of the person. `remove` resolves also when there was nothing. */
export interface DraftAccount {
  list(): Promise<Draft[]>;
  put(draft: Draft): Promise<Draft>;
  remove(key: string): Promise<void>;
}

/** Where something went wrong without stopping the person: the draft still lives in the page. */
export type DraftStep = "storage_write" | "storage_read";

export interface DraftStoreOptions {
  storage: DraftStorage;
  account: DraftAccount;
  /** The clock and the timers. Default: the system's. */
  clock?: Clock;
  /** The pause in the typing after which the browser keeps it. Default 400. */
  deviceDelayMs?: number;
  /** How often, at most, the account is told. Default 3000. */
  accountDelayMs?: number;
  /** A draft not written for this many days is gone. Default 30, as the server's. */
  lifetimeDays?: number;
  /** Storage that failed. Never the text of a draft. */
  onError?: (error: unknown, step: DraftStep) => void;
}

type Listener = () => void;

/** The moment a draft is compared by with what the account has. */
const versionOf = (draft: KeptDraft): string =>
  (draft.isSynced ? draft.accountSavedAt : undefined) ?? draft.savedAt;

/** What goes on from `current` is newer than it, also in a browser whose clock is behind the one that wrote it. */
const stampAfter = (current: KeptDraft | undefined, now: string): string => {
  const last = current ? Date.parse(versionOf(current)) : 0;
  return Date.parse(now) > last ? now : new Date(last + 1).toISOString();
};

/**
 * The drafts of one person in one browser. Typing keeps them here after a short pause and in the account every few seconds; the newer of
 * the two wins. Nothing here knows about a screen: `/react` wraps it in hooks.
 */
export function createDraftStore(options: DraftStoreOptions) {
  const { storage, account } = options;
  const clock = options.clock ?? systemClock;
  const now = () => clock.now();
  const { lifetimeDays, onError } = options;
  const deviceDelayMs = options.deviceDelayMs ?? 400;
  const accountDelayMs = options.accountDelayMs ?? 3_000;

  let drafts = new Map<string, KeptDraft>();
  const unwritten = new Set<string>();
  const states = new Map<string, DraftState>();
  const listeners = new Set<Listener>();
  /** Grows when the person leaves: what was being waited for then is not theirs to keep any more. */
  let generation = 0;
  let isLoaded = false;
  let loading: Promise<void> | null = null;
  let cancelDevice: (() => void) | null = null;
  let cancelAccount: (() => void) | null = null;
  let pushing: Promise<void> | null = null;
  /** The very versions the account will not take. */
  const refused = new WeakSet<KeptDraft>();
  /** Lists being waited for, and what the account took away meanwhile: they may still bring it. Key and moment of the removal. */
  let pulls = 0;
  const removedDuringPull = new Map<string, string>();

  const notify = () => {
    // A new map for every change: who reads a snapshot sees that something moved.
    drafts = new Map(drafts);
    for (const listener of listeners) listener();
  };
  const stateOf = (draft: KeptDraft): DraftState =>
    unwritten.has(draft.key) ? "saving" : draft.isSynced ? "account" : "device";
  const settle = (draft: KeptDraft) => {
    drafts.set(draft.key, draft);
    states.set(draft.key, stateOf(draft));
  };

  const writeDevice = async () => {
    cancelDevice?.();
    cancelDevice = null;
    const keys = [...unwritten];
    unwritten.clear();
    await Promise.all(
      keys.map(async (key) => {
        const draft = drafts.get(key);
        if (!draft) return;
        try {
          await storage.write(draft);
        } catch (error) {
          // Without storage the draft still lives in the page and goes to the account.
          onError?.(error, "storage_write");
        }
        // Typed again while the browser was writing: that one is what counts.
        if (drafts.get(key) === draft) settle(draft);
      }),
    );
    if (keys.length > 0) notify();
  };

  const scheduleAccount = () => {
    if (cancelAccount) return;
    cancelAccount = clock.schedule(() => {
      cancelAccount = null;
      void push();
    }, accountDelayMs);
  };

  const change = (draft: KeptDraft) => {
    unwritten.add(draft.key);
    settle(draft);
    notify();
    cancelDevice?.();
    cancelDevice = clock.schedule(() => void writeDevice(), deviceDelayMs);
    scheduleAccount();
  };

  /** Tells the account of every draft it does not have yet. A failure leaves them for the next time. */
  async function push(): Promise<void> {
    if (pushing) return pushing;
    const mine = generation;
    pushing = (async () => {
      await writeDevice();
      for (const draft of drafts.values()) {
        if (generation !== mine) return;
        if (draft.isSynced || refused.has(draft)) continue;
        try {
          if (draft.isRemoved) {
            await account.remove(draft.key);
            if (pulls > 0) removedDuringPull.set(draft.key, draft.savedAt);
            if (drafts.get(draft.key) !== draft) continue;
            drafts.delete(draft.key);
            states.delete(draft.key);
            await storage.remove(draft.key);
          } else {
            const kept = await account.put({
              key: draft.key,
              values: draft.values,
              base: draft.base,
              savedAt: draft.savedAt,
            });
            // Typed again meanwhile: that one goes next time.
            if (drafts.get(draft.key) !== draft) continue;
            const isOurs = Date.parse(kept.savedAt) <= Date.parse(draft.savedAt);
            const winner: KeptDraft = isOurs
              ? { ...draft, isSynced: true, accountSavedAt: kept.savedAt }
              : { ...kept, isRemoved: false, isSynced: true, refusal: draft.refusal };
            settle(winner);
            await storage.write(winner);
          }
        } catch (error) {
          if (error instanceof DraftRefusedError) {
            refused.add(draft);
            continue;
          }
          // No connection: the browser still has it, and says so.
          return;
        } finally {
          notify();
        }
      }
    })();
    try {
      await pushing;
    } finally {
      pushing = null;
    }
  }

  async function readDevice(): Promise<void> {
    const mine = generation;
    let kept: KeptDraft[] = [];
    try {
      kept = await storage.readAll();
    } catch (error) {
      onError?.(error, "storage_read");
    }
    if (generation !== mine) return;
    const at = now();
    for (const draft of kept) {
      if (isExpired(draft, at, lifetimeDays)) {
        await storage.remove(draft.key).catch(() => undefined);
        continue;
      }
      // Typed before the browser answered: what is in the page is newer.
      if (!drafts.has(draft.key)) settle(draft);
    }
    isLoaded = true;
    notify();
  }

  return {
    /** Reads what the browser kept. Before it is done every key reads as having no draft. */
    load(): Promise<void> {
      loading ??= readDevice().finally(() => (loading = null));
      return loading;
    },

    /** Brings what the account has: what another browser wrote after this one wins here too. */
    async pull(): Promise<void> {
      const mine = generation;
      // What the browser kept may be newer than the account, and is not known before it is read.
      await loading;
      // What the list says is from before the writes that end while it travels: it cannot take those away.
      const before = new Map(drafts);
      let listed: Draft[];
      pulls += 1;
      try {
        listed = (await account.list()).filter(({ key, savedAt }) => {
          const removedAt = removedDuringPull.get(key);
          return removedAt === undefined || Date.parse(savedAt) > Date.parse(removedAt);
        });
      } finally {
        pulls -= 1;
        if (pulls === 0) removedDuringPull.clear();
      }
      if (generation !== mine) return;
      const inAccount = new Set(listed.map(({ key }) => key));
      let isChanged = false;
      for (const arriving of listed) {
        const here = drafts.get(arriving.key) ?? null;
        const candidate: KeptDraft = {
          ...arriving,
          isRemoved: false,
          isSynced: true,
          refusal: null,
        };
        if (here && Date.parse(arriving.savedAt) <= Date.parse(versionOf(here))) continue;
        if (here && !here.isRemoved && isSameValue(here.values, arriving.values) && here.isSynced)
          continue;
        settle({ ...candidate, refusal: here?.refusal ?? null });
        await storage.write(candidate).catch(() => undefined);
        if (generation !== mine) return;
        isChanged = true;
      }
      // Gone from the account (sent or given up elsewhere, or old): gone here too, unless this browser has something newer to tell.
      for (const draft of drafts.values()) {
        const known = before.get(draft.key);
        const wasThere = known?.isSynced && known.savedAt === draft.savedAt;
        if (draft.isSynced && wasThere && !inAccount.has(draft.key)) {
          drafts.delete(draft.key);
          states.delete(draft.key);
          await storage.remove(draft.key).catch(() => undefined);
          isChanged = true;
        }
      }
      if (isChanged) notify();
      if ([...drafts.values()].some((draft) => !draft.isSynced)) scheduleAccount();
    },

    push,

    /** Writes now what is waiting for the pause: the page is being hidden or closed. */
    flush: writeDevice,

    isLoaded: () => isLoaded,

    /** The draft by key, or null; never one that was sent or given up. */
    read(key: string): KeptDraft | null {
      const draft = drafts.get(key);
      return draft && !draft.isRemoved ? draft : null;
    },

    state: (key: string): DraftState | null =>
      drafts.get(key)?.isRemoved === false ? (states.get(key) ?? null) : null,

    /** Every draft, for who lists them. A new map after each change. */
    snapshot: (): ReadonlyMap<string, KeptDraft> => drafts,

    /** What the person typed. The same values again change nothing. */
    keep(key: string, values: FieldValues, base: FieldValues | null): void {
      const current = drafts.get(key);
      if (
        current &&
        !current.isRemoved &&
        isSameValue(current.values, values) &&
        isSameValue(current.base, base)
      )
        return;
      change({
        key,
        values,
        base,
        savedAt: stampAfter(current, now()),
        isRemoved: false,
        isSynced: false,
        refusal: null,
      });
    },

    /** Sent and taken, or given up: gone from here at once and from the account as soon as it hears. */
    remove(key: string): void {
      const current = drafts.get(key);
      if (!current || current.isRemoved) return;
      const savedAt = stampAfter(current, now());
      change({ ...current, savedAt, isRemoved: true, isSynced: false, refusal: null });
      // Nothing is being typed: the other browsers stop offering it at once, not after the pause of typing.
      void push();
    },

    /** The send that waited was refused: the draft stays, with why, until the form shows it. */
    refuse(key: string, refusal: DraftRefusal): void {
      const current = drafts.get(key);
      if (!current || current.isRemoved) return;
      settle({ ...current, refusal });
      notify();
      void storage.write({ ...current, refusal }).catch(() => undefined);
    },

    /** The form showed the refusal: it is the form's from now on. */
    takeRefusal(key: string): DraftRefusal | null {
      const current = drafts.get(key);
      if (!current?.refusal) return null;
      const { refusal } = current;
      settle({ ...current, refusal: null });
      void storage.write({ ...current, refusal: null }).catch(() => undefined);
      return refusal;
    },

    /** Leaving the account: nothing of this person stays in the browser. */
    async clear(): Promise<void> {
      generation += 1;
      cancelDevice?.();
      cancelAccount?.();
      cancelDevice = null;
      cancelAccount = null;
      unwritten.clear();
      drafts = new Map();
      states.clear();
      await storage.clear();
      notify();
    },

    subscribe(listener: Listener): () => void {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

export type DraftStore = ReturnType<typeof createDraftStore>;

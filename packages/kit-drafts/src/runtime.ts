import { type Clock, systemClock } from "./clock.ts";
import {
  createDraftStore,
  type DraftRefusal,
  type DraftStep,
  type DraftStorage,
  type DraftStore,
} from "./draft-store.ts";
import { type Fetch, httpDraftAccount, httpSend, readDraftRefusal, type Refusal } from "./http.ts";
import { indexedDbDraftStorage, indexedDbOutboxStorage } from "./indexed-db-storage.ts";
import { createOutbox, type Outbox, type OutboxEntry, type OutboxStorage } from "./outbox.ts";
import { type DraftAddresses, draftAddressesAt } from "./protocol.ts";
import { createTabChannel, createTabLock, type Exclusively, type TabChannel } from "./tabs.ts";

export type OutboxOutcome =
  | { kind: "taken"; entry: OutboxEntry }
  | { kind: "refused"; entry: OutboxEntry; refusal: DraftRefusal };

/** The drafts of the person signed in, in this browser: the store, the queue and the events of the page tied together. */
export interface DraftsRuntime {
  personId: string;
  store: DraftStore;
  outbox: Outbox;
  /** Keeps a send that did not reach the server, to go by itself when the connection is back. */
  queue: (entry: Omit<OutboxEntry, "id" | "queuedAt" | "sentCount" | "place">) => Promise<void>;
  /** Hears what happened to each send that waited. */
  onOutcome: (listener: (outcome: OutboxOutcome) => void) => () => void;
  /** Asks the account for what another browser wrote, unless it was just asked. */
  pullSoon: () => void;
  /** The connection is back: tell the account and send what waited. The `online` event of the page already calls it. */
  reconnected: () => void;
  /** Hears the connection coming back, for what keeps its own sends. */
  onReconnected: (listener: () => void) => () => void;
  /** An open form says that its send waits: the notice of the queue does not say it twice. Returns how to stop saying it. */
  showWaiting: (draftKey: string) => () => void;
  /** The keys whose wait an open form is saying now. A new set after each change. */
  waitingOnScreen: () => ReadonlySet<string>;
  onScreenChange: (listener: () => void) => () => void;
  /** Before leaving the account: what the browser has goes to it, as far as the connection lets. */
  send: () => Promise<void>;
  /** Stops listening to the page. The drafts stay. */
  stop: () => void;
  /** Left the account: nothing of the person stays in the browser. */
  leave: () => Promise<void>;
}

/** What the runtime listens to. The page's own by default; a test gives its own. */
export interface BrowserEnvironment {
  window: Pick<Window, "addEventListener" | "removeEventListener">;
  document: Pick<Document, "addEventListener" | "removeEventListener" | "visibilityState">;
  isOnline: () => boolean;
  /** Where the person is, to go back to it from the queue. */
  place: () => string;
}

export interface BrowserDraftsOptions {
  personId: string;
  /** The routes of the account: a path (`/api/drafts`, where `createDraftRoutes` is mounted) or the addresses themselves. */
  routes?: DraftAddresses | string;
  /** The name of the IndexedDB database of the app. Default `kit-drafts`. */
  database?: string;
  /** The `fetch` of the app (its cookie, its headers). Default the page's. */
  fetch?: Fetch;
  /** Reads what the server refused with. Default: `{ error: { code, fields } }`. */
  readRefusal?: (body: unknown) => Refusal;
  /** Other storage than the browser's, for tests. */
  storage?: { drafts: DraftStorage; outbox: OutboxStorage };
  clock?: Clock;
  /** One tab sends at a time. Default: Web Locks, or a lease in `localStorage`. */
  exclusively?: Exclusively;
  /** How the tabs tell each other that the queue changed. Default: `BroadcastChannel`. Null: they do not. */
  channel?: TabChannel | null;
  environment?: BrowserEnvironment | null;
  deviceDelayMs?: number;
  accountDelayMs?: number;
  lifetimeDays?: number;
  /** Long enough for the form that queued to draw its own line about it. Default 1000. */
  handoverMs?: number;
  /** While something waits (a send, or a draft the account does not have) and the network seems up, the server is asked again this often. Default 15000. */
  retryEveryMs?: number;
  /** Opening a form brings what another browser wrote, but not more often than this. Default 5000. */
  pullAtMostEveryMs?: number;
  onError?: (error: unknown, step: DraftStep) => void;
}

const pageEnvironment = (): BrowserEnvironment | null =>
  typeof window === "undefined" || typeof document === "undefined"
    ? null
    : {
        window,
        document,
        isOnline: () => navigator.onLine,
        place: () => `${location.pathname}${location.search}`,
      };

/**
 * The drafts of one person in this page. Build it once per person signed in, after the sign in, and give it to the provider of
 * `/react`; call `leave()` on sign out. It keeps the drafts in IndexedDB and in the account, sends the queue when the connection is back
 * (and every few seconds while something waits), and writes what is pending before the page is hidden.
 */
export function createBrowserDrafts(options: BrowserDraftsOptions): DraftsRuntime {
  const { personId } = options;
  const clock = options.clock ?? systemClock;
  const database = options.database ?? "kit-drafts";
  const handoverMs = options.handoverMs ?? 1000;
  const retryEveryMs = options.retryEveryMs ?? 15_000;
  const pullAtMostEveryMs = options.pullAtMostEveryMs ?? 5000;
  const environment = options.environment === undefined ? pageEnvironment() : options.environment;
  const place = { database, personId };
  const routes =
    typeof options.routes === "object" ? options.routes : draftAddressesAt(options.routes);
  const fetcher = options.fetch;
  const channel =
    options.channel === undefined ? createTabChannel(`${database}:${personId}`) : options.channel;

  const listeners = new Set<(outcome: OutboxOutcome) => void>();
  const tell = (outcome: OutboxOutcome) => {
    for (const listener of listeners) listener(outcome);
  };
  const store = createDraftStore({
    storage: options.storage?.drafts ?? indexedDbDraftStorage(place),
    account: httpDraftAccount(routes, fetcher),
    clock,
    ...(options.deviceDelayMs !== undefined && { deviceDelayMs: options.deviceDelayMs }),
    ...(options.accountDelayMs !== undefined && { accountDelayMs: options.accountDelayMs }),
    ...(options.lifetimeDays !== undefined && { lifetimeDays: options.lifetimeDays }),
    ...(options.onError && { onError: options.onError }),
  });
  const outbox = createOutbox({
    storage: options.storage?.outbox ?? indexedDbOutboxStorage(place),
    send: httpSend(options.readRefusal ?? readDraftRefusal, fetcher),
    exclusively: options.exclusively ?? createTabLock(`${database}:${personId}:outbox`),
    onTaken: (entry) => {
      if (!entry.keepsDraft) store.remove(entry.draftKey);
      tell({ kind: "taken", entry });
      channel?.post();
    },
    onRefused: (entry, refusal) => {
      store.refuse(entry.draftKey, refusal);
      tell({ kind: "refused", entry, refusal });
      channel?.post();
    },
  });
  // Another tab queued or sent: read the queue again, so this one shows the same.
  const stopListeningToTabs = channel?.subscribe(() => void outbox.load());

  const nowMs = () => Date.parse(clock.now());
  let lastPull = Number.NEGATIVE_INFINITY;
  let hasLeft = false;
  const pull = () => {
    if (hasLeft) return;
    lastPull = nowMs();
    store.pull().catch(() => undefined);
  };
  const reconnectedListeners = new Set<() => void>();
  const reconnected = () => {
    for (const listener of reconnectedListeners) listener();
    void store.push();
    pull();
    void outbox.flush();
  };

  void (async () => {
    await Promise.all([store.load(), outbox.load()]);
    pull();
    if (outbox.entries().length > 0) void outbox.flush();
  })();

  const cleanups: (() => void)[] = [];
  if (environment) {
    const { window, document } = environment;
    // What waits for the pause is written before the page can be taken away.
    const flush = () => void store.flush();
    const visibility = () => {
      if (document.visibilityState === "hidden") void store.flush();
      else if (nowMs() - lastPull > pullAtMostEveryMs) pull();
    };
    window.addEventListener("online", reconnected);
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", visibility);
    let cancelRetry: () => void = () => undefined;
    const retry = () => {
      if (environment.isOnline()) {
        if (outbox.entries().length > 0) void outbox.flush();
        // Asks for nothing when the account has every draft.
        void store.push();
      }
      cancelRetry = clock.schedule(retry, retryEveryMs);
    };
    cancelRetry = clock.schedule(retry, retryEveryMs);
    cleanups.push(
      () => window.removeEventListener("online", reconnected),
      () => window.removeEventListener("pagehide", flush),
      () => document.removeEventListener("visibilitychange", visibility),
      () => cancelRetry(),
    );
  }

  // Counted: the form that queues and the line it then draws may say the same key for a moment.
  const sayingCount = new Map<string, number>();
  let onScreen: ReadonlySet<string> = new Set();
  const screenListeners = new Set<() => void>();
  const say = (draftKey: string, step: 1 | -1) => {
    const count = (sayingCount.get(draftKey) ?? 0) + step;
    if (count > 0) sayingCount.set(draftKey, count);
    else sayingCount.delete(draftKey);
    onScreen = new Set(sayingCount.keys());
    for (const listener of screenListeners) listener();
  };
  const showWaiting = (draftKey: string) => {
    say(draftKey, 1);
    let isDone = false;
    return () => {
      if (isDone) return;
      isDone = true;
      say(draftKey, -1);
    };
  };

  const stopListening = () => {
    for (const cleanup of cleanups.splice(0)) cleanup();
    stopListeningToTabs?.();
  };

  return {
    personId,
    store,
    outbox,
    async queue(entry) {
      // Queued from an open form, which says it next: the notice never flashes before it does.
      const release = showWaiting(entry.draftKey);
      try {
        await outbox.add({
          ...entry,
          id: crypto.randomUUID(),
          queuedAt: clock.now(),
          sentCount: 0,
          place: environment?.place() ?? "",
        });
        channel?.post();
      } finally {
        clock.schedule(release, handoverMs);
      }
    },
    onOutcome(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    pullSoon() {
      if (nowMs() - lastPull > pullAtMostEveryMs) pull();
    },
    reconnected,
    onReconnected(listener) {
      reconnectedListeners.add(listener);
      return () => reconnectedListeners.delete(listener);
    },
    showWaiting,
    waitingOnScreen: () => onScreen,
    onScreenChange(listener) {
      screenListeners.add(listener);
      return () => screenListeners.delete(listener);
    },
    send: () => store.push().catch(() => undefined),
    stop() {
      stopListening();
      channel?.close();
    },
    async leave() {
      hasLeft = true;
      stopListening();
      try {
        await Promise.all([store.clear(), outbox.clear()]);
        channel?.post();
      } finally {
        // Last: a closed channel throws on `post`.
        channel?.close();
      }
    },
  };
}

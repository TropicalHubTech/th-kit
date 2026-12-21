import {
  CloseCode,
  ErrorCode,
  HEARTBEAT_SECONDS,
  compareEventIds,
  parseServerMessage,
  type ChannelFormat,
  type ClientMessage,
  type EventMessage,
  type EventsOf,
  type PayloadOf,
} from "@tropicalhub/kit-realtime/protocol";

/**
 * Framework-agnostic realtime client (browser, phone or test): one WebSocket shared by every subscription, reconnect with
 * exponential backoff and jitter, resume from the last event id seen on each channel, duplicate events dropped, and a polling
 * fallback per subscription while the socket is not working. It touches no DOM and no framework.
 *
 * Contract for a screen: `subscribe(channel, { onEvent, onResync, poll })`, or the typed `subscribeTo(format, key, handlers)`.
 *  - `onResync` means "read the state over HTTP now". It runs once the channel is live (first subscription, and after any
 *    reconnect that may have missed events), so the screen needs no separate first fetch.
 *  - `onEvent` is a nudge with a small payload; the screen may apply it or simply refetch.
 *  - `poll` is the same HTTP read; it runs on a timer only while the socket is down. It may return the number of seconds to
 *    wait before the next poll.
 */
export interface Subscriber {
  onEvent(event: EventMessage): void;
  onResync?(): void;
  /** Not allowed or no such thing: no events will ever come, and polling stops for this subscriber. */
  onForbidden?(): void;
  poll?(): Promise<number | void>;
}

export type RealtimeStatus = "idle" | "connecting" | "open" | "polling";

export interface SocketLike {
  send(data: string): void;
  close(code?: number, reason?: string): void;
  onopen: ((event: unknown) => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: ((event: { code: number }) => void) | null;
  onerror: ((event: unknown) => void) | null;
}

export interface ClientOptions {
  /** `wss://site/realtime` (the session cookie rides on the handshake). A function is read on every attempt. */
  url: string | (() => string);
  createSocket?: (url: string) => SocketLike;
  /** Timer seam: runs `run` after `ms` and returns its canceller. Tests drive it by hand. */
  schedule?: (run: () => void, ms: number) => () => void;
  random?: () => number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  /** Failed attempts in a row before subscribers with `poll` start polling. */
  failuresBeforePolling?: number;
  connectTimeoutMs?: number;
  defaultPollMs?: number;
}

export interface RealtimeClient {
  subscribe(channel: string, subscriber: Subscriber): () => void;
  status(): RealtimeStatus;
  onStatus(listener: (status: RealtimeStatus) => void): () => void;
  /** Skips the wait before the next attempt (the tab came back, the network returned). */
  reconnectNow(): void;
  close(): void;
}

/** Handlers for one declared channel: one function per event, each with its payload typed by the format. */
export interface TypedHandlers<Format extends ChannelFormat<any>> {
  on?: {
    [Name in EventsOf<Format>]?: (payload: PayloadOf<Format, Name>, event: EventMessage) => void;
  };
  onResync?(): void;
  onForbidden?(): void;
  poll?(): Promise<number | void>;
}

/** Subscribes to a declared channel: the name is built by the format and each event arrives with its payload type. */
export function subscribeTo<Format extends ChannelFormat<any>>(
  client: RealtimeClient,
  format: Format,
  key: string | number,
  handlers: TypedHandlers<Format>,
): () => void {
  const on = handlers.on as
    | Record<string, ((payload: unknown, event: EventMessage) => void) | undefined>
    | undefined;
  return client.subscribe(format.name(key), {
    onEvent: (event) => on?.[event.event]?.(event.payload, event),
    ...(handlers.onResync ? { onResync: handlers.onResync } : {}),
    ...(handlers.onForbidden ? { onForbidden: handlers.onForbidden } : {}),
    ...(handlers.poll ? { poll: handlers.poll } : {}),
  });
}

interface ChannelState {
  subscribers: Set<Subscriber>;
  /** Joined while the channel was not live: they have no state yet, even when the resume says that nothing was missed. */
  unread: Set<Subscriber>;
  lastId: string | null;
  recentIds: Set<string>;
  isLive: boolean;
  /** Asked for on the socket that is open now, answered or not: leaving has to be said. */
  isRequested: boolean;
  isForbidden: boolean;
  /** Times in a row the server could not open it now, and the wait before asking again. */
  refusals: number;
  cancelRetry: (() => void) | null;
}

/**
 * More than a resume may send again: the server keeps up to `maxReplay` (200) late rows per channel and repeats them on every
 * resume of the next two minutes. With fewer ids than that, each repeated event pushes out the id of the next one.
 */
const RECENT_IDS = 1_024;

export function createRealtimeClient(options: ClientOptions): RealtimeClient {
  const schedule =
    options.schedule ??
    ((run, ms) => {
      const handle = setTimeout(run, ms);
      return () => clearTimeout(handle);
    });
  const random = options.random ?? Math.random;
  const baseDelayMs = options.baseDelayMs ?? 500;
  const maxDelayMs = options.maxDelayMs ?? 30_000;
  const failuresBeforePolling = options.failuresBeforePolling ?? 2;
  const connectTimeoutMs = options.connectTimeoutMs ?? 8_000;
  const defaultPollMs = options.defaultPollMs ?? 3_000;
  const createSocket =
    options.createSocket ?? ((url: string) => new WebSocket(url) as unknown as SocketLike);
  const socketSupported = options.createSocket !== undefined || typeof WebSocket !== "undefined";

  const channels = new Map<string, ChannelState>();
  const statusListeners = new Set<(status: RealtimeStatus) => void>();
  const pollers = new Map<Subscriber, { cancel: () => void }>();
  let current: RealtimeStatus = "idle";
  let socket: SocketLike | null = null;
  let failures = 0;
  /** Connections in a row that said hello and died before a heartbeat: accepted, but not working. */
  let briefConnections = 0;
  let isProven = true;
  let cancelReconnect: (() => void) | null = null;
  let cancelWatchdog: (() => void) | null = null;
  let heartbeatMs = HEARTBEAT_SECONDS * 1000;
  let isClosed = false;
  let isOpen = false;

  /** Runs one handler of a screen. What it throws is still an uncaught error, but not one that stops the others or the client. */
  const guard = (run: () => void): void => {
    try {
      run();
    } catch (error) {
      schedule(() => {
        throw error;
      }, 0);
    }
  };

  const setStatus = (next: RealtimeStatus) => {
    if (next === current) return;
    current = next;
    for (const listener of Array.from(statusListeners)) guard(() => listener(next));
  };

  const send = (message: ClientMessage) => {
    socket?.send(JSON.stringify(message));
  };

  const armWatchdog = (ms: number) => {
    cancelWatchdog?.();
    cancelWatchdog = schedule(() => {
      // Nothing heard in time (no hello, no heartbeat): the socket is dead even if the browser has not noticed.
      socket?.close(4000, "silent");
      handleClosed(socket, CloseCode.GoingAway);
    }, ms);
  };

  function stopPolling() {
    for (const loop of pollers.values()) loop.cancel();
    pollers.clear();
  }

  function startPolling(subscriber: Subscriber) {
    if (!subscriber.poll || pollers.has(subscriber)) return;
    const loop = { cancel: () => {} };
    pollers.set(subscriber, loop);
    const arm = (ms: number) => {
      loop.cancel = schedule(() => void cycle(), ms);
    };
    const cycle = async () => {
      let nextMs = defaultPollMs;
      try {
        const seconds = await subscriber.poll?.();
        if (typeof seconds === "number" && seconds > 0) nextMs = Math.max(500, seconds * 1000);
      } catch {
        // A failed poll waits the default and tries again; the screen shows its own error state.
      }
      // Stopped meanwhile (socket back, unsubscribed, closed): the entry is gone, or belongs to a newer loop. Nothing is re-armed.
      if (pollers.get(subscriber) === loop && current === "polling" && !isClosed) arm(nextMs);
    };
    arm(0);
  }

  function beginPolling() {
    setStatus("polling");
    for (const state of channels.values())
      if (!state.isForbidden) for (const subscriber of state.subscribers) startPolling(subscriber);
  }

  function subscribeOnServer(channel: string, state: ChannelState) {
    if (state.isForbidden) return;
    state.isRequested = true;
    send(
      state.lastId === null
        ? { type: "subscribe", channel }
        : { type: "subscribe", channel, after: state.lastId },
    );
  }

  /** Half of the delay is fixed and half is random, so that many clients do not come back together. */
  const backoffMs = (attempts: number): number => {
    const exponent = Math.max(0, Math.min(attempts - 1, 10));
    const ceiling = Math.min(maxDelayMs, baseDelayMs * 2 ** exponent);
    return Math.round(ceiling / 2 + random() * (ceiling / 2));
  };

  function stopRetry(state: ChannelState) {
    state.cancelRetry?.();
    state.cancelRetry = null;
  }

  /** The server could not open the channel now (its database blinked, no place left): the socket is fine, so only this is asked again. */
  function retryLater(channel: string, state: ChannelState) {
    state.isLive = false;
    state.isRequested = false;
    state.refusals += 1;
    stopRetry(state);
    state.cancelRetry = schedule(() => {
      state.cancelRetry = null;
      if (isOpen && channels.get(channel) === state) subscribeOnServer(channel, state);
    }, backoffMs(state.refusals));
  }

  function connect() {
    if (isClosed || socket !== null || channels.size === 0) return;
    if (!socketSupported) {
      beginPolling();
      return;
    }
    if (current !== "polling") setStatus("connecting");
    const url = typeof options.url === "function" ? options.url() : options.url;
    const created = createSocket(url);
    socket = created;
    armWatchdog(connectTimeoutMs);
    created.onopen = () => {
      if (socket !== created) return;
      isOpen = true;
      for (const [channel, state] of channels) subscribeOnServer(channel, state);
    };
    created.onmessage = (event) => {
      if (socket !== created || typeof event.data !== "string") return;
      handleMessage(event.data);
    };
    created.onclose = (event) => handleClosed(created, event.code);
    created.onerror = () => {
      // `close` follows an error; the failure is counted there.
    };
  }

  function handleMessage(text: string) {
    const message = parseServerMessage(text);
    if (message === null) return;
    armWatchdog(heartbeatMs * 2);
    switch (message.type) {
      case "hello": {
        heartbeatMs = message.heartbeatSeconds * 1000;
        armWatchdog(heartbeatMs * 2);
        // Starting over on every hello would hammer a server that accepts and drops, and the screen would never poll.
        failures = briefConnections;
        isProven = false;
        stopPolling();
        setStatus("open");
        return;
      }
      case "heartbeat":
        isProven = true;
        briefConnections = 0;
        failures = 0;
        return;
      case "subscribed": {
        const state = channels.get(message.channel);
        if (!state) return;
        state.isLive = true;
        state.refusals = 0;
        if (state.lastId === null || message.resync) state.lastId = message.cursor;
        const readers = Array.from(message.resync ? state.subscribers : state.unread);
        state.unread.clear();
        for (const subscriber of readers) guard(() => subscriber.onResync?.());
        return;
      }
      case "event": {
        const state = channels.get(message.channel);
        if (!state || state.recentIds.has(message.id)) return;
        state.recentIds.add(message.id);
        if (state.recentIds.size > RECENT_IDS)
          state.recentIds.delete(state.recentIds.values().next().value as string);
        if (state.lastId === null || compareEventIds(message.id, state.lastId) > 0)
          state.lastId = message.id;
        if (state.subscribers.size === 1) {
          // The common case: no copy of the set per event.
          (state.subscribers.values().next().value as Subscriber).onEvent(message);
          return;
        }
        for (const subscriber of Array.from(state.subscribers))
          guard(() => subscriber.onEvent(message));
        return;
      }
      case "error": {
        if (message.channel === undefined) return;
        const state = channels.get(message.channel);
        if (!state) return;
        if (
          message.code === ErrorCode.Unavailable ||
          message.code === ErrorCode.TooManySubscriptions
        )
          return retryLater(message.channel, state);
        if (message.code !== ErrorCode.Forbidden) return;
        state.isForbidden = true;
        state.isLive = false;
        state.isRequested = false;
        for (const subscriber of Array.from(state.subscribers)) {
          pollers.get(subscriber)?.cancel();
          pollers.delete(subscriber);
          guard(() => subscriber.onForbidden?.());
        }
        return;
      }
      default:
        return;
    }
  }

  function handleClosed(closed: SocketLike | null, code: number) {
    if (closed === null || socket !== closed) return;
    socket = null;
    isOpen = false;
    cancelWatchdog?.();
    cancelWatchdog = null;
    for (const state of channels.values()) {
      state.isLive = false;
      state.isRequested = false;
      state.refusals = 0;
      stopRetry(state);
      // What was refused may be allowed now.
      if (code === CloseCode.AccessChanged) state.isForbidden = false;
    }
    if (isClosed) return;
    // Asked by the server to come in again, as somebody else or with other permissions: not a failure, and nothing to wait for.
    const isInvited = code === CloseCode.SessionEnded || code === CloseCode.AccessChanged;
    if (!isInvited) {
      failures += 1;
      if (!isProven) briefConnections += 1;
    }
    isProven = true;
    if (failures >= failuresBeforePolling) beginPolling();
    else if (current !== "polling") setStatus("connecting");
    const wait = isInvited ? 0 : backoffMs(failures);
    cancelReconnect?.();
    cancelReconnect = schedule(() => {
      cancelReconnect = null;
      connect();
    }, wait);
  }

  return {
    subscribe(channel, subscriber) {
      if (isClosed) return () => {};
      let state = channels.get(channel);
      if (!state) {
        state = {
          subscribers: new Set(),
          unread: new Set(),
          lastId: null,
          recentIds: new Set(),
          isLive: false,
          isRequested: false,
          isForbidden: false,
          refusals: 0,
          cancelRetry: null,
        };
        channels.set(channel, state);
      }
      state.subscribers.add(subscriber);
      if (!state.isLive) state.unread.add(subscriber);
      if (state.isForbidden) schedule(() => subscriber.onForbidden?.(), 0);
      else if (state.isLive) schedule(() => subscriber.onResync?.(), 0);
      else if (socket === null && cancelReconnect === null) connect();
      else if (socket !== null && state.subscribers.size === 1 && isOpen)
        subscribeOnServer(channel, state);
      if (current === "polling" && !state.isForbidden) startPolling(subscriber);
      return () => {
        const existing = channels.get(channel);
        if (!existing?.subscribers.delete(subscriber)) return;
        existing.unread.delete(subscriber);
        pollers.get(subscriber)?.cancel();
        pollers.delete(subscriber);
        if (existing.subscribers.size > 0) return;
        channels.delete(channel);
        stopRetry(existing);
        if (existing.isRequested) send({ type: "unsubscribe", channel });
        if (channels.size === 0) {
          cancelReconnect?.();
          cancelReconnect = null;
          cancelWatchdog?.();
          cancelWatchdog = null;
          const closing = socket;
          socket = null;
          isOpen = false;
          closing?.close(1000, "idle");
          failures = 0;
          briefConnections = 0;
          isProven = true;
          setStatus("idle");
        }
      };
    },
    status: () => current,
    onStatus(listener) {
      statusListeners.add(listener);
      return () => statusListeners.delete(listener);
    },
    reconnectNow() {
      if (isClosed || socket !== null || channels.size === 0) return;
      cancelReconnect?.();
      cancelReconnect = null;
      connect();
    },
    close() {
      isClosed = true;
      cancelReconnect?.();
      cancelWatchdog?.();
      stopPolling();
      for (const state of channels.values()) stopRetry(state);
      const closing = socket;
      socket = null;
      isOpen = false;
      closing?.close(1000, "closed");
      channels.clear();
      setStatus("idle");
    },
  };
}

export interface BrowserClientOptions extends Omit<ClientOptions, "url"> {
  /** Path of the socket on the site's own host (the session cookie rides on the handshake). Default `/realtime`. */
  path?: string;
}

/**
 * The page's one realtime client. Nothing is opened until a screen subscribes, and the address is read from `location` on every
 * attempt, so creating it during server rendering is harmless (the server never subscribes).
 */
export function createBrowserRealtimeClient(options: BrowserClientOptions = {}): RealtimeClient {
  const { path = "/realtime", ...rest } = options;
  return createRealtimeClient({
    ...rest,
    url: () => {
      if (typeof location === "undefined") return "";
      return `${location.protocol === "https:" ? "wss:" : "ws:"}//${location.host}${path}`;
    },
  });
}

import type { EventMessage, ServerMessage } from "@tropicalhubtech/kit-realtime/protocol";
import {
  createRealtimeClient,
  type ClientOptions,
  type RealtimeClient,
  type RealtimeStatus,
  type SocketLike,
  type Subscriber,
} from "./client.ts";

/** A scriptable stand-in for the realtime client, for screen tests: nothing connects, the test says what arrives. */
export interface FakeRealtimeClient extends RealtimeClient {
  /** Delivers an event to everyone listening on the channel (ids grow by one, like the outbox). */
  emit(channel: string, event: string, payload?: unknown): void;
  /** Tells the listeners to read the state over HTTP now (first live subscription, or a reconnect that may have missed events). */
  resync(channel: string): void;
  /** The server refused the channel: `onForbidden` runs and no event will come. */
  forbid(channel: string): void;
  setStatus(status: RealtimeStatus): void;
  /** Runs the `poll` of every listener of the channel (what the real client does on a timer while the socket is down). */
  runPolls(channel: string): Promise<void>;
  subscribersOf(channel: string): Subscriber[];
}

export function createFakeRealtimeClient(
  options: { resyncOnSubscribe?: boolean } = {},
): FakeRealtimeClient {
  const resyncOnSubscribe = options.resyncOnSubscribe ?? true;
  const channels = new Map<string, Set<Subscriber>>();
  const statusListeners = new Set<(status: RealtimeStatus) => void>();
  let status: RealtimeStatus = "idle";
  let nextId = 1;
  const subscribersOf = (channel: string) => [...(channels.get(channel) ?? [])];
  const setStatus = (next: RealtimeStatus) => {
    if (next === status) return;
    status = next;
    for (const listener of Array.from(statusListeners)) listener(next);
  };
  return {
    subscribe(channel, subscriber) {
      const members = channels.get(channel) ?? new Set<Subscriber>();
      members.add(subscriber);
      channels.set(channel, members);
      if (status === "idle") setStatus("open");
      if (resyncOnSubscribe) queueMicrotask(() => subscriber.onResync?.());
      return () => {
        members.delete(subscriber);
        if (members.size === 0) channels.delete(channel);
        if (channels.size === 0) setStatus("idle");
      };
    },
    status: () => status,
    onStatus(listener) {
      statusListeners.add(listener);
      return () => void statusListeners.delete(listener);
    },
    reconnectNow() {},
    close() {
      channels.clear();
      setStatus("idle");
    },
    emit(channel, event, payload = {}) {
      const message: EventMessage = {
        type: "event",
        channel,
        id: String(nextId++),
        event,
        payload,
        at: "2026-01-01T00:00:00.000Z",
      };
      for (const subscriber of subscribersOf(channel)) subscriber.onEvent(message);
    },
    resync(channel) {
      for (const subscriber of subscribersOf(channel)) subscriber.onResync?.();
    },
    forbid(channel) {
      for (const subscriber of subscribersOf(channel)) subscriber.onForbidden?.();
    },
    setStatus,
    async runPolls(channel) {
      for (const subscriber of subscribersOf(channel)) await subscriber.poll?.();
    },
    subscribersOf,
  };
}

/** A WebSocket the test drives by hand: it records what the client sent and says what the server answers. */
export class FakeSocket implements SocketLike {
  sent: Array<Record<string, unknown>> = [];
  closedWith: number | null = null;
  onopen: ((event: unknown) => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: ((event: { code: number }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  send(data: string) {
    this.sent.push(JSON.parse(data) as Record<string, unknown>);
  }
  close(code = 1000) {
    this.closedWith = code;
  }
  /** The connection opens and the server says hello. */
  open() {
    this.onopen?.({});
    this.receive({ type: "hello", heartbeatSeconds: 20, authenticated: false });
  }
  receive(message: ServerMessage) {
    this.onmessage?.({ data: JSON.stringify(message) });
  }
  /** The connection dies (1006: abnormal, like a lost network). */
  drop(code = 1006) {
    this.onclose?.({ code });
  }
}

export interface FakeSocketHarness {
  client: RealtimeClient;
  sockets: FakeSocket[];
  last(): FakeSocket;
  /** Moves the clock and runs every timer that falls due, in order. */
  advance(ms: number): Promise<void>;
}

/** The REAL realtime client on fake sockets and hand-driven timers, to prove reconnection, replay and polling through a screen core. */
export function createFakeSocketHarness(overrides: Partial<ClientOptions> = {}): FakeSocketHarness {
  let clock = 0;
  const timers: Array<{ at: number; run: () => void; live: boolean }> = [];
  const sockets: FakeSocket[] = [];
  const client = createRealtimeClient({
    url: "wss://app.test/realtime",
    createSocket: () => {
      const socket = new FakeSocket();
      sockets.push(socket);
      return socket;
    },
    schedule: (run, ms) => {
      const timer = { at: clock + ms, run, live: true };
      timers.push(timer);
      return () => void (timer.live = false);
    },
    random: () => 0.5,
    baseDelayMs: 1_000,
    maxDelayMs: 8_000,
    ...overrides,
  });
  const advance = async (ms: number) => {
    const until = clock + ms;
    for (;;) {
      const due = timers
        .filter((timer) => timer.live && timer.at <= until)
        .sort((a, b) => a.at - b.at)[0];
      if (!due) break;
      due.live = false;
      clock = Math.max(clock, due.at);
      due.run();
      await Promise.resolve();
    }
    clock = until;
  };
  return { client, sockets, advance, last: () => sockets[sockets.length - 1] as FakeSocket };
}

// Socket Mode for one app: the events come over a WebSocket Slack opens through `apps.connections.open`. Every envelope is
// acknowledged at once, before any work; a refresh opens the new connection before the old one closes; a lost connection comes
// back with backoff and jitter; stopping is clean. The WebSocket, the clock, the randomness and the sleeping are injected.
import { limiterKeyOf, resolveSecret } from "./credentials.ts";
import { SlackError, isSlackError } from "./errors.ts";
import { isObject, type Transport } from "./transport.ts";
import type { SlackAppConfig, SlackLogger } from "./types.ts";

/** The part of a WebSocket the kit uses. The global `WebSocket` fits it. */
export interface SocketLike {
  send(data: string): void;
  close(): void;
  addEventListener(
    type: "open" | "message" | "close" | "error",
    listener: (event: any) => void,
  ): void;
}

export type SocketState = "stopped" | "connecting" | "ready" | "reconnecting" | "fatal";

export interface SocketStatus {
  state: SocketState;
  connections: number;
  /** The last reason it could not stay connected (a fixed code, never a URL). */
  lastProblem: string | null;
}

export interface SocketOptions {
  app: SlackAppConfig;
  transport: Transport;
  /** Gets the payload of every `events_api` envelope, after it was acknowledged. */
  onEvent: (appId: string, payload: unknown) => void;
  /** The connection was down: events may have been missed between these two moments (epoch ms). Close the gap with a backfill. */
  onGap?: (gap: { appId: string; from: number; to: number }) => void;
  /** The app can no longer connect (Socket Mode turned off, the app token refused). Nothing is retried. */
  onFatal?: (reason: string) => void;
  log?: SlackLogger | undefined;
  createSocket?: (url: string) => SocketLike;
  random?: () => number;
  baseBackoffMs?: number;
  maxBackoffMs?: number;
  /** Time to wait for `hello` after the socket opens. Default 10000. */
  helloTimeoutMs?: number;
  /** A connection that lived this long counts as stable and resets the backoff. Default 10000. */
  stableAfterMs?: number;
  /** At most this many envelopes processed at once. Default 32. */
  concurrency?: number;
}

export interface SocketRunner {
  start(): Promise<void>;
  stop(): Promise<void>;
  status(): SocketStatus;
}

/** Slack allows up to 10 connections per app. */
const CONNECTIONS_MAX = 10;
const FATAL_CODES = new Set([
  "invalid_auth",
  "not_allowed_token_type",
  "access_denied",
  "missing_scope",
  "not_authed",
  "account_inactive",
  "token_revoked",
]);

interface Live {
  socket: SocketLike;
  openedAt: number;
  ready: boolean;
}

export function createSocketRunner(options: SocketOptions): SocketRunner {
  const { app, transport } = options;
  const create =
    options.createSocket ?? ((url: string) => new WebSocket(url) as unknown as SocketLike);
  const random = options.random ?? Math.random;
  const base = options.baseBackoffMs ?? 500;
  const max = options.maxBackoffMs ?? 30_000;
  const helloTimeoutMs = options.helloTimeoutMs ?? 10_000;
  const stableAfterMs = options.stableAfterMs ?? 10_000;
  const concurrency = options.concurrency ?? 32;
  const log = (entry: Record<string, string | number | boolean | null>) =>
    options.log?.({ appId: app.appId, ...entry });

  let state: SocketState = "stopped";
  let stopping = false;
  let lastProblem: string | null = null;
  let failures = 0;
  let downSince: number | null = null;
  let reconnecting = false;
  let everReady = false;
  const live = new Set<Live>();

  // A bounded pool: the socket loop only enqueues, so an acknowledgement is never held up by slow work.
  const queue: unknown[] = [];
  let running = 0;
  function pump() {
    while (running < concurrency && queue.length > 0) {
      const payload = queue.shift();
      running += 1;
      Promise.resolve()
        .then(() => options.onEvent(app.appId, payload))
        .catch(() => log({ event: "event_handler_failed" }))
        .finally(() => {
          running -= 1;
          pump();
        });
    }
  }
  const QUEUE_MAX = 10_000;

  function wait(ms: number): Promise<void> {
    return transport.sleep(ms);
  }

  function problem(code: string) {
    lastProblem = code;
    log({ event: "socket_problem", reason: code });
  }

  /** Opens one connection and resolves when it said `hello`. Throws a SlackError when it cannot. */
  async function open(): Promise<Live> {
    const token = await resolveSecret(app.appToken);
    const body = await transport.call({
      method: "apps.connections.open",
      token,
      access: "read",
      limiterKey: limiterKeyOf(app, "apps.connections.open"),
    });
    const url = typeof body.url === "string" ? body.url : "";
    if (!/^(wss:\/\/|ws:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/)/.test(url))
      throw new SlackError({
        kind: "unavailable",
        operation: "apps.connections.open",
        hint: "Slack returned no WebSocket URL.",
      });
    const socket = create(url);
    const connection: Live = { socket, openedAt: transport.now(), ready: false };
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const settle = (error?: SlackError) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (error) {
          try {
            socket.close();
          } catch {
            /* already closed */
          }
          reject(error);
        } else resolve();
      };
      const timer = setTimeout(
        () =>
          settle(
            new SlackError({
              kind: "unavailable",
              operation: "socket",
              hint: "No hello from Slack in time.",
            }),
          ),
        helloTimeoutMs,
      );
      socket.addEventListener("message", (event) => {
        let message: unknown;
        try {
          message = JSON.parse(typeof event.data === "string" ? event.data : String(event.data));
        } catch {
          return;
        }
        if (!isObject(message)) return;
        if (message.type === "hello") {
          connection.ready = true;
          settle();
          return;
        }
        handle(connection, message);
      });
      socket.addEventListener("close", () => {
        if (!settled)
          settle(
            new SlackError({
              kind: "unavailable",
              operation: "socket",
              hint: "The socket closed before hello.",
            }),
          );
        else closed(connection);
      });
      socket.addEventListener("error", () => {
        if (!settled)
          settle(
            new SlackError({
              kind: "unavailable",
              operation: "socket",
              hint: "The socket failed to open.",
            }),
          );
      });
    });
    live.add(connection);
    return connection;
  }

  function handle(connection: Live, message: Record<string, unknown>) {
    const envelopeId = typeof message.envelope_id === "string" ? message.envelope_id : null;
    // Acknowledge first. Slack retries what is not acknowledged; whatever the kit does with the event comes after.
    if (envelopeId !== null) {
      try {
        connection.socket.send(JSON.stringify({ envelope_id: envelopeId }));
      } catch {
        log({ event: "ack_failed" });
      }
    }
    if (message.type === "events_api") {
      if (queue.length >= QUEUE_MAX) {
        // An event that was acknowledged and dropped is a hole: say so, so the project closes it with a backfill.
        log({ event: "backpressure_drop" });
        const at = transport.now();
        options.onGap?.({ appId: options.app.appId, from: at, to: at });
      } else {
        queue.push(message.payload);
        pump();
      }
    } else if (message.type === "disconnect") {
      const reason = typeof message.reason === "string" ? message.reason : "";
      if (reason === "link_disabled") {
        fatal("link_disabled");
      } else {
        // `warning` or `refresh_requested`: the new connection first, the old one after.
        log({ event: "refresh", reason: reason || "unknown" });
        void replace(connection);
      }
    }
  }

  function fatal(reason: string) {
    state = "fatal";
    stopping = true;
    problem(reason);
    for (const connection of Array.from(live)) {
      try {
        connection.socket.close();
      } catch {
        /* closing */
      }
    }
    live.clear();
    options.onFatal?.(reason);
  }

  async function replace(old: Live) {
    if (stopping || live.size >= CONNECTIONS_MAX) return;
    try {
      await open();
    } catch (error) {
      problem(isSlackError(error) ? (error.code ?? error.kind) : "open_failed");
      return; // the old connection stays until it closes, and `closed` reconnects if it was the last one
    }
    live.delete(old);
    try {
      old.socket.close();
    } catch {
      /* closing */
    }
  }

  function closed(connection: Live) {
    live.delete(connection);
    if (stopping || live.size > 0) return;
    if (connection.ready && transport.now() - connection.openedAt >= stableAfterMs) failures = 0;
    downSince ??= transport.now();
    void reconnect();
  }

  async function reconnect() {
    if (reconnecting || stopping) return;
    reconnecting = true;
    state = "reconnecting";
    try {
      while (!stopping && live.size === 0) {
        try {
          await open();
          state = "ready";
          const from = downSince;
          downSince = null;
          if (from !== null && everReady)
            options.onGap?.({ appId: app.appId, from, to: transport.now() });
          everReady = true;
          log({ event: "socket_ready", connections: live.size });
          return;
        } catch (error) {
          failures += 1;
          const code = isSlackError(error) ? (error.code ?? error.kind) : "open_failed";
          problem(code);
          if (isSlackError(error) && error.code && FATAL_CODES.has(error.code)) {
            fatal(error.code);
            return;
          }
          const retryAfter = isSlackError(error) && error.retryAfterMs ? error.retryAfterMs : 0;
          const ceiling = Math.min(max, base * 2 ** Math.min(failures, 16));
          await wait(Math.max(retryAfter, Math.floor(random() * ceiling)));
        }
      }
    } finally {
      reconnecting = false;
    }
  }

  return {
    async start() {
      if (state !== "stopped" && state !== "fatal") return;
      stopping = false;
      state = "connecting";
      downSince = transport.now();
      reconnecting = false;
      await reconnect();
    },
    async stop() {
      stopping = true;
      for (const connection of Array.from(live)) {
        try {
          connection.socket.close();
        } catch {
          /* closing */
        }
      }
      live.clear();
      queue.length = 0;
      state = "stopped";
      // Let what is already being processed finish.
      while (running > 0) await wait(5);
    },
    status: () => ({ state, connections: live.size, lastProblem }),
  };
}

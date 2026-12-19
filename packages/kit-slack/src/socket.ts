// Socket Mode for one app: the events come over a WebSocket Slack opens through `apps.connections.open`. An envelope is
// acknowledged only after the project's side accepted it (it was written down), so what is not accepted comes again; a refresh
// opens the new connection before the old one closes; a lost or silent connection comes back with backoff and jitter; stopping is
// clean. The WebSocket, the clock, the randomness and the sleeping are injected.
import { limiterKeyOf, resolveSecret } from "./credentials.ts";
import { SlackError, isSlackError } from "./errors.ts";
import { isObject, type Transport } from "./transport.ts";
import type { SlackAppConfig, SlackLogger } from "./types.ts";

/** The part of a WebSocket the kit uses. The global `WebSocket` fits it, through `createDefaultSocket`. */
export interface SocketLike {
  send(data: string): void;
  close(): void;
  /** True when this socket tells the kit about the ping frames of the server: only then is silence a sign of a dead link. */
  readonly observesPings?: boolean;
  addEventListener(
    type: "open" | "message" | "close" | "error" | "ping",
    listener: (event: any) => void,
  ): void;
}

/**
 * A WebSocket whose pings are visible, in Bun (the `ping` event) and in Node (the `undici:websocket:ping` diagnostics channel,
 * which carries the socket it is about). Other runtimes get a socket that is not watched for silence.
 */
export function createDefaultSocket(url: string): SocketLike {
  const raw = new WebSocket(url) as unknown as SocketLike & {
    ping?: unknown;
    addEventListener: SocketLike["addEventListener"];
  };
  const bunLike = typeof raw.ping === "function";
  const pingListeners: ((event: unknown) => void)[] = [];
  let subscribed = false;
  const subscribeNode = async () => {
    if (subscribed || bunLike) return;
    subscribed = true;
    try {
      const channels = await import("node:diagnostics_channel");
      const onPing = (message: unknown) => {
        if (isObject(message) && message.websocket === raw)
          for (const listener of pingListeners) listener({});
      };
      channels.subscribe("undici:websocket:ping", onPing);
      raw.addEventListener("close", () => channels.unsubscribe("undici:websocket:ping", onPing));
    } catch {
      /* no diagnostics channel here */
    }
  };
  // The undici channel was checked on Node 24, where its `websocket` is the socket itself: an older Node is not judged by silence.
  const nodeMajor =
    typeof process !== "undefined" && process.versions?.node
      ? Number(process.versions.node.split(".")[0])
      : 0;
  const nodeLike = !bunLike && nodeMajor >= 24;
  if (nodeLike) void subscribeNode();
  return {
    observesPings: bunLike || nodeLike,
    send: (data) => raw.send(data),
    close: () => raw.close(),
    addEventListener(type, listener) {
      if (type === "ping") {
        if (bunLike) raw.addEventListener("ping" as never, listener);
        else pingListeners.push(listener);
      } else raw.addEventListener(type, listener);
    },
  };
}

export type SocketState = "stopped" | "connecting" | "ready" | "reconnecting" | "fatal";

export interface SocketStatus {
  state: SocketState;
  connections: number;
  /** The last reason it could not stay connected (a fixed code, never a URL). */
  lastProblem: string | null;
  /** Epoch ms of the last frame (a message or a ping) of any connection. */
  lastFrameAt: number | null;
  /** True between the first envelope that was not accepted and the first one that was. */
  overloaded: boolean;
}

export interface SocketOptions {
  app: SlackAppConfig;
  transport: Transport;
  /**
   * Gets the payload of every `events_api` envelope. Returning true is the acknowledgement: the project's side has it in hand
   * (written down). False or a failure leaves the envelope unacknowledged, so Slack sends it again, and counts as overload.
   */
  accept: (appId: string, payload: unknown) => Promise<boolean>;
  /**
   * The connection was down, or the kit refused envelopes: events may have been missed between these two moments (epoch ms). `from`
   * is null when the last frame of the previous run is not known (its record could not be read).
   */
  onGap?: (gap: { appId: string; from: number | null; to: number }) => void;
  /** The app can no longer connect (Socket Mode turned off, the app token refused). Nothing is retried. */
  onFatal?: (reason: string) => void;
  /** Called with the time of the last frame, at most every `frameReportMs` and once when the runner stops. */
  onFrame?: (at: number) => void;
  /** The last frame of the previous run (from the project's store): the first connection reports a gap since then. */
  lastFrameAt?: number | null;
  /** False when the record of the last frame could not be read: the first connection then reports a gap with no start. */
  lastFrameKnown?: boolean;
  log?: SlackLogger | undefined;
  createSocket?: (url: string) => SocketLike;
  random?: () => number;
  baseBackoffMs?: number;
  maxBackoffMs?: number;
  /** Time to wait for `hello` after the socket opens. Default 10000. */
  helloTimeoutMs?: number;
  /** A connection that lived this long counts as stable and resets the backoff. Default 10000. */
  stableAfterMs?: number;
  /** A watched connection with no frame and no ping for this long is dead (the official SDK waits 30000 for a server ping). */
  silenceTimeoutMs?: number;
  /** How often silence is checked. Default 5000. */
  watchdogIntervalMs?: number;
  frameReportMs?: number;
  /**
   * An overload ends, and its gap is reported, once envelopes were accepted again and none was refused for this long. One window
   * for a whole overload however many times the queue filled up in it. Default 2000.
   */
  overloadQuietMs?: number;
}

export interface SocketRunner {
  start(): Promise<void>;
  stop(): Promise<void>;
  status(): SocketStatus;
}

/** Slack allows up to 10 connections per app. */
export const CONNECTIONS_MAX = 10;
/** Errors of `apps.connections.open` that no retry fixes. */
const FATAL_CODES = new Set([
  "invalid_auth",
  "not_allowed_token_type",
  "access_denied",
  "missing_scope",
  "not_authed",
  "account_inactive",
  "token_revoked",
  "token_expired",
  "user_removed_from_team",
  "team_access_not_granted",
]);

interface Live {
  socket: SocketLike;
  openedAt: number;
  lastFrameAt: number;
  ready: boolean;
  /** A `disconnect` was already acted on for this connection: a repeat is ignored. */
  retiring: boolean;
}

export function createSocketRunner(options: SocketOptions): SocketRunner {
  const { app, transport } = options;
  const create = options.createSocket ?? createDefaultSocket;
  const random = options.random ?? Math.random;
  const base = options.baseBackoffMs ?? 500;
  const max = options.maxBackoffMs ?? 30_000;
  const helloTimeoutMs = options.helloTimeoutMs ?? 10_000;
  const stableAfterMs = options.stableAfterMs ?? 10_000;
  const silenceTimeoutMs = options.silenceTimeoutMs ?? 30_000;
  const watchdogIntervalMs = options.watchdogIntervalMs ?? 5_000;
  const frameReportMs = options.frameReportMs ?? 30_000;
  const log = (entry: Record<string, string | number | boolean | null>) =>
    options.log?.({ appId: app.appId, ...entry });

  let state: SocketState = "stopped";
  let stopping = false;
  let lastProblem: string | null = null;
  let failures = 0;
  let downSince: number | null = null;
  let reconnecting = false;
  const startUnknown = options.lastFrameKnown === false;
  let everReady = false;
  let lastFrameAt: number | null = options.lastFrameAt ?? null;
  let lastReportedAt = 0;
  let overloadSince: number | null = null;
  let overloadTimer: ReturnType<typeof setTimeout> | null = null;
  const overloadQuietMs = options.overloadQuietMs ?? 2_000;
  function endOverload() {
    if (overloadTimer !== null) clearTimeout(overloadTimer);
    overloadTimer = null;
    if (overloadSince === null) return;
    options.onGap?.({ appId: app.appId, from: overloadSince, to: transport.now() });
    overloadSince = null;
  }
  let watchdog: ReturnType<typeof setInterval> | null = null;
  let firstAttemptDone: (() => void) | null = null;
  const live = new Set<Live>();
  /** Sockets that are opening: counted against the limit, and closed by `stop`. */
  const opening = new Set<SocketLike>();

  const wait = (ms: number): Promise<void> => transport.sleep(ms);

  function problem(code: string) {
    lastProblem = code;
    log({ event: "socket_problem", reason: code });
  }

  function touch(connection: Live) {
    const at = transport.now();
    connection.lastFrameAt = at;
    lastFrameAt = at;
    // While envelopes are being refused the time is not written: after a crash the gap must begin before the refusals.
    if (overloadSince === null && at - lastReportedAt >= frameReportMs) {
      lastReportedAt = at;
      options.onFrame?.(at);
    }
  }

  const closeQuietly = (socket: SocketLike) => {
    try {
      socket.close();
    } catch {
      /* already closed */
    }
  };

  // Openings run one after the other, so a replacement and a reconnection never both end up holding a socket.
  let openingTurn: Promise<unknown> = Promise.resolve();
  function serially<T>(work: () => Promise<T>): Promise<T> {
    const run = openingTurn.then(work, work);
    openingTurn = run.catch(() => undefined);
    return run;
  }

  /** Opens one connection and resolves when it said `hello`. Throws a SlackError when it cannot. */
  function open(): Promise<Live> {
    return serially(openNow);
  }

  async function openNow(): Promise<Live> {
    // The limit is checked and taken in one step, before anything is awaited: two openings never both pass it.
    if (live.size + opening.size >= CONNECTIONS_MAX)
      throw new SlackError({
        kind: "unavailable",
        operation: "socket",
        code: "too_many_connections",
        hint: "The app already holds the most connections Slack allows.",
      });
    const reserved: SocketLike = { send() {}, close() {}, addEventListener() {} };
    opening.add(reserved);
    let socket: SocketLike | null = null;
    try {
      const token = await resolveSecret(options.app.appToken);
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
      if (stopping) throw stoppedError();
      socket = create(url);
      const created = socket;
      opening.delete(reserved);
      opening.add(created);
      const connection: Live = {
        socket: created,
        openedAt: transport.now(),
        lastFrameAt: transport.now(),
        ready: false,
        retiring: false,
      };
      await new Promise<void>((resolve, reject) => {
        let settled = false;
        const settle = (error?: SlackError) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          if (error) {
            closeQuietly(created);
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
        created.addEventListener("message", (event) => {
          let message: unknown;
          try {
            message = JSON.parse(typeof event.data === "string" ? event.data : String(event.data));
          } catch {
            return;
          }
          if (!isObject(message)) return;
          touch(connection);
          if (message.type === "hello") {
            connection.ready = true;
            settle();
            return;
          }
          void handle(connection, message);
        });
        created.addEventListener("ping", () => touch(connection));
        created.addEventListener("close", () => {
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
        created.addEventListener("error", () => {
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
      // A stop that came while the socket was opening owns it: it is closed here, never left open behind the stop.
      if (stopping) {
        closeQuietly(created);
        throw stoppedError();
      }
      live.add(connection);
      return connection;
    } finally {
      opening.delete(reserved);
      if (socket) opening.delete(socket);
    }
  }

  const stoppedError = () =>
    new SlackError({ kind: "unavailable", operation: "socket", hint: "The runner is stopping." });

  async function handle(connection: Live, message: Record<string, unknown>) {
    const envelopeId = typeof message.envelope_id === "string" ? message.envelope_id : null;
    if (message.type === "events_api") {
      let accepted = false;
      try {
        accepted = await options.accept(app.appId, message.payload);
      } catch {
        accepted = false;
      }
      if (!accepted) {
        // Not acknowledged: Slack sends it again. The window of this overload is reported once, when it ends.
        if (overloadSince === null) {
          overloadSince = transport.now();
          log({ event: "envelope_not_accepted" });
        }
        if (overloadTimer !== null) clearTimeout(overloadTimer);
        overloadTimer = null;
        return;
      }
      if (overloadSince !== null) {
        if (overloadTimer !== null) clearTimeout(overloadTimer);
        overloadTimer = setTimeout(endOverload, overloadQuietMs);
        (overloadTimer as { unref?: () => void }).unref?.();
      }
    }
    if (envelopeId !== null) {
      try {
        connection.socket.send(JSON.stringify({ envelope_id: envelopeId }));
      } catch {
        log({ event: "ack_failed" });
      }
    }
    if (message.type === "disconnect") {
      if (connection.retiring) return;
      connection.retiring = true;
      const reason = typeof message.reason === "string" ? message.reason : "";
      if (reason === "link_disabled") {
        fatal("link_disabled");
      } else if (reason === "warning" || reason === "refresh_requested") {
        // The new connection first, the old one after.
        log({ event: "refresh", reason });
        void replace(connection);
      } else {
        // Any other reason: Slack is ending this connection. Close it and come back, as the official SDK does.
        log({ event: "disconnect", reason: reason === "" ? "unknown" : reason.slice(0, 40) });
        closeQuietly(connection.socket);
      }
    }
  }

  function fatal(reason: string) {
    state = "fatal";
    stopping = true;
    problem(reason);
    for (const connection of Array.from(live)) closeQuietly(connection.socket);
    for (const socket of Array.from(opening)) closeQuietly(socket);
    live.clear();
    stopWatchdog();
    options.onFatal?.(reason);
  }

  async function replace(old: Live) {
    if (stopping) return;
    try {
      await open();
    } catch (error) {
      old.retiring = false; // the old one stays, and a later refresh asks again
      problem(isSlackError(error) ? (error.code ?? error.kind) : "open_failed");
      return;
    }
    live.delete(old);
    closeQuietly(old.socket);
  }

  function closed(connection: Live) {
    // A close that arrives late (a runtime that waits for the handshake before it closes) for a socket nobody holds any more is nothing.
    if (!live.delete(connection)) return;
    if (stopping || live.size > 0) return;
    if (connection.ready && transport.now() - connection.openedAt >= stableAfterMs) failures = 0;
    // The hole begins at the last frame that came, not at the moment the close was noticed.
    downSince ??= connection.lastFrameAt;
    void reconnect();
  }

  async function reconnect() {
    if (reconnecting || stopping) return;
    reconnecting = true;
    state = "reconnecting";
    try {
      while (!stopping && live.size === 0) {
        try {
          // Somebody else's opening (a refresh) may have given the app its connection while this one waited its turn.
          await serially(async () => (live.size === 0 ? openNow() : undefined));
          if (live.size === 0) continue;
          state = "ready";
          const from = downSince;
          downSince = null;
          if (!everReady && startUnknown)
            options.onGap?.({ appId: app.appId, from: null, to: transport.now() });
          else if (from !== null && (everReady || options.lastFrameAt != null))
            options.onGap?.({ appId: app.appId, from, to: transport.now() });
          everReady = true;
          log({ event: "socket_ready", connections: live.size });
          firstAttemptDone?.();
          return;
        } catch (error) {
          if (stopping) return;
          failures += 1;
          const code = isSlackError(error) ? (error.code ?? error.kind) : "open_failed";
          problem(code);
          firstAttemptDone?.();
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

  function startWatchdog() {
    if (watchdog !== null) return;
    watchdog = setInterval(() => {
      const at = transport.now();
      for (const connection of Array.from(live)) {
        // Only a socket that reports pings can be judged by silence: an idle but healthy one is pinged by Slack.
        if (!connection.socket.observesPings) continue;
        if (at - connection.lastFrameAt <= silenceTimeoutMs) continue;
        problem("silent_connection");
        connection.retiring = true;
        closeQuietly(connection.socket);
        // A fake or a half-open socket may not report its own close: do it here.
        closed(connection);
      }
    }, watchdogIntervalMs);
    (watchdog as { unref?: () => void }).unref?.();
  }

  function stopWatchdog() {
    if (watchdog !== null) clearInterval(watchdog);
    watchdog = null;
  }

  return {
    async start() {
      if (state !== "stopped" && state !== "fatal") return;
      stopping = false;
      state = "connecting";
      downSince = options.lastFrameAt ?? transport.now();
      reconnecting = false;
      startWatchdog();
      // The first attempt is waited for; a network that is down at boot keeps being retried in the background, and `stop` works.
      const first = new Promise<void>((resolve) => (firstAttemptDone = resolve));
      void reconnect().finally(() => firstAttemptDone?.());
      await first;
    },
    async stop() {
      stopping = true;
      stopWatchdog();
      for (const connection of Array.from(live)) closeQuietly(connection.socket);
      for (const socket of Array.from(opening)) closeQuietly(socket);
      live.clear();
      state = "stopped";
      endOverload();
      if (lastFrameAt !== null) options.onFrame?.(lastFrameAt);
    },
    status: () => ({
      state,
      connections: live.size,
      lastProblem,
      lastFrameAt,
      overloaded: overloadSince !== null,
    }),
  };
}

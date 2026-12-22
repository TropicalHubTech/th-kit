// Socket Mode for one app: the events come over a WebSocket Slack opens through `apps.connections.open`. An envelope is
// acknowledged only after the project's side accepted it (it was written down), so what is not accepted comes again; a refresh
// opens the new connection before the old one closes; every reopening waits longer than the one before it (with jitter and a
// ceiling) until a connection has stayed up for a while, so a server that closes or renews again and again is never hammered; one
// gap is reported for a whole episode of reconnection; stopping cancels every wait. The WebSocket, the clock, the randomness and
// the sleeping are injected.
import { limiterKeyOf, resolveSecret } from "./credentials.ts";
import { SlackError, isSlackError } from "./errors.ts";
import { isObject, safeLog, type Transport } from "./transport.ts";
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
   * is null when the last frame of the previous run is not known (its record could not be read). One call for a whole episode of
   * reconnection, made once a connection has stayed up for `stableAfterMs`; `to` is when that episode last came back.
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
  /** A connection that lived this long counts as stable: it ends the episode (and its gap is reported) and resets the backoff. Default 10000. */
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
  const sink = safeLog(options.log);
  const log = (entry: Record<string, string | number | boolean | null>) =>
    sink?.({ appId: app.appId, ...entry });

  /** One start of the runner: every wait and every loop of it ends with its signal, so a start after a stop never meets an old loop. */
  let run = new AbortController();
  run.abort();
  let state: SocketState = "stopped";
  let lastProblem: string | null = null;
  /** Reopenings since a connection last stayed up for `stableAfterMs`: the first costs no wait, every one after it a longer one. */
  let attempts = 0;
  /** Where the hole of the episode begins, and when the episode last came back (null while it is down). */
  let downSince: number | null = null;
  let episodeTo: number | null = null;
  /** The `from` of the gap of the episode, as the first connection of it decided; `undefined`: no gap. */
  let episodeFrom: number | null | undefined;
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

  /** The wait before the next opening: none for the first after a stable connection, then growing, with jitter and a ceiling. */
  async function pause(signal: AbortSignal, retryAfterMs = 0) {
    const step = attempts++;
    const ceiling = Math.min(max, base * 2 ** Math.min(step - 1, 16));
    const delay = step === 0 ? 0 : Math.floor(ceiling / 2 + random() * (ceiling / 2));
    if (Math.max(delay, retryAfterMs) > 0)
      await transport.sleep(Math.max(delay, retryAfterMs), signal);
  }

  /** A connection that has stayed up long enough ends the episode: one gap for all of it, and the next reopening is not made to wait. */
  function checkStable() {
    const at = transport.now();
    for (const connection of live)
      if (connection.ready && at - connection.openedAt >= stableAfterMs) {
        attempts = 0;
        if (episodeTo !== null && episodeFrom !== undefined)
          options.onGap?.({ appId: app.appId, from: episodeFrom, to: episodeTo });
        downSince = null;
        episodeTo = null;
        episodeFrom = undefined;
        return;
      }
  }

  function problem(code: string) {
    lastProblem = code;
    log({ event: "socket_problem", reason: code });
  }

  function touch(connection: Live) {
    const at = transport.now();
    connection.lastFrameAt = at;
    lastFrameAt = at;
    // While envelopes are being refused the time is not written: after a crash the gap must begin before the refusals.
    if (overloadSince === null && downSince === null && at - lastReportedAt >= frameReportMs) {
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
  function open(signal: AbortSignal): Promise<Live> {
    return serially(() => openNow(signal));
  }

  async function openNow(signal: AbortSignal): Promise<Live> {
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
      // The app token comes from the project: one that never answers (or fails) is its own reason, retried with waiting like any
      // other, and a stop does not wait for it.
      const token = await new Promise<string>((resolve, reject) => {
        const onStop = () => reject(stoppedError());
        signal.addEventListener("abort", onStop, { once: true });
        resolveSecret(options.app.appToken)
          .then(resolve, () =>
            reject(
              new SlackError({
                kind: "unavailable",
                operation: "socket",
                code: "app_token_unavailable",
                hint: "The app token did not come from the project (it failed, is empty or did not answer in time): it is asked again with waiting.",
              }),
            ),
          )
          .finally(() => signal.removeEventListener("abort", onStop));
      });
      const body = await transport.call({
        method: "apps.connections.open",
        token,
        access: "read",
        signal,
        limiterKey: limiterKeyOf(app, "apps.connections.open"),
      });
      const url = typeof body.url === "string" ? body.url : "";
      if (!/^(wss:\/\/|ws:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/)/.test(url))
        throw new SlackError({
          kind: "unavailable",
          operation: "apps.connections.open",
          hint: "Slack returned no WebSocket URL.",
        });
      if (signal.aborted) throw stoppedError();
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
          signal.removeEventListener("abort", onStop);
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
                failure: "timeout",
                hint: "No hello from Slack in time.",
              }),
            ),
          helloTimeoutMs,
        );
        const onStop = () => settle(stoppedError());
        signal.addEventListener("abort", onStop, { once: true });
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
                failure: "disconnected",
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
                failure: "network",
                hint: "The socket failed to open.",
              }),
            );
        });
      });
      // A stop that came while the socket was opening owns it: it is closed here, never left open behind the stop.
      if (signal.aborted) {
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
        // The new connection first, the old one after: a renewal asked again and again waits longer each time.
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
    run.abort();
    problem(reason);
    for (const connection of Array.from(live)) closeQuietly(connection.socket);
    for (const socket of Array.from(opening)) closeQuietly(socket);
    live.clear();
    stopWatchdog();
    options.onFatal?.(reason);
  }

  async function replace(old: Live) {
    const { signal } = run;
    if (signal.aborted) return;
    checkStable();
    await pause(signal);
    // The old one may have gone while this waited: the reconnection is then the one that opens.
    if (signal.aborted || !live.has(old)) return;
    try {
      await open(signal);
    } catch (error) {
      if (signal.aborted) return;
      old.retiring = false; // the old one stays, and a later refresh asks again
      problem(isSlackError(error) ? (error.code ?? error.kind) : "open_failed");
      return;
    }
    live.delete(old);
    closeQuietly(old.socket);
  }

  function closed(connection: Live) {
    // A close that arrives late (a runtime that waits for the handshake before it closes) for a socket nobody holds any more is nothing.
    if (!live.has(connection)) return;
    checkStable();
    live.delete(connection);
    if (run.signal.aborted || live.size > 0) return;
    // The hole begins at the last frame that came, not at the moment the close was noticed.
    downSince ??= connection.lastFrameAt;
    if (connection.ready && episodeFrom === undefined) episodeFrom = connection.lastFrameAt;
    void reconnect();
  }

  function becomeReady() {
    state = "ready";
    if (episodeTo === null && episodeFrom === undefined)
      episodeFrom =
        !everReady && startUnknown
          ? null
          : downSince !== null && (everReady || options.lastFrameAt != null)
            ? downSince
            : undefined;
    episodeTo = transport.now();
    // The very first connection of an app with no record of an earlier one has no hole to protect: its frames are written from the
    // start, so a process that dies in its first seconds still leaves the time its successor needs.
    if (!everReady && !startUnknown && options.lastFrameAt == null) {
      downSince = null;
      lastReportedAt = transport.now();
      options.onFrame?.(lastReportedAt);
    }
    everReady = true;
    log({ event: "socket_ready", connections: live.size });
    firstAttemptDone?.();
    checkStable();
  }

  async function reconnect() {
    const { signal } = run;
    if (signal.aborted) return;
    state = "reconnecting";
    let retryAfterMs = 0;
    while (!signal.aborted) {
      await pause(signal, retryAfterMs);
      retryAfterMs = 0;
      try {
        // Somebody else's opening (a refresh) may have given the app its connection while this one waited its turn.
        await serially(async () => (live.size === 0 ? openNow(signal) : undefined));
        if (live.size === 0) continue;
        becomeReady();
        return;
      } catch (error) {
        if (signal.aborted) return;
        const code = isSlackError(error)
          ? (error.code ?? error.failure ?? error.kind)
          : "open_failed";
        problem(code);
        firstAttemptDone?.();
        if (isSlackError(error) && error.code && FATAL_CODES.has(error.code)) {
          fatal(error.code);
          return;
        }
        retryAfterMs = isSlackError(error) && error.retryAfterMs ? error.retryAfterMs : 0;
      }
    }
  }

  function startWatchdog() {
    if (watchdog !== null) return;
    watchdog = setInterval(() => {
      checkStable();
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
      run = new AbortController();
      state = "connecting";
      attempts = 0;
      downSince = options.lastFrameAt ?? transport.now();
      episodeTo = null;
      episodeFrom = undefined;
      startWatchdog();
      // The first attempt is waited for; a network that is down at boot keeps being retried in the background, and `stop` works.
      const first = new Promise<void>((resolve) => (firstAttemptDone = resolve));
      void reconnect().finally(() => firstAttemptDone?.());
      await first;
    },
    async stop() {
      run.abort();
      stopWatchdog();
      for (const connection of Array.from(live)) closeQuietly(connection.socket);
      for (const socket of Array.from(opening)) closeQuietly(socket);
      live.clear();
      state = "stopped";
      endOverload();
      // While an episode is open the frames of its connections were not written: what is written is where its hole begins.
      const written = downSince ?? lastFrameAt;
      if (written !== null) options.onFrame?.(written);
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

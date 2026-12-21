import type { Server, ServerWebSocket, WebSocketHandler } from "bun";
import type { ChannelRegistry, Viewer } from "./channels.ts";
import { ACCESS_CHANGED_CHANNEL, type Outbox, type OutboxRow } from "./outbox.ts";
import {
  CloseCode,
  DEFAULT_REALTIME_PATH,
  ErrorCode,
  HEARTBEAT_SECONDS,
  MAX_CLIENT_MESSAGE_BYTES,
  MAX_SUBSCRIPTIONS_PER_CONNECTION,
  parseClientMessage,
  type ServerMessage,
} from "./protocol.ts";

// The hub: WebSocket connections on `Bun.serve`, subscriptions authorised on every subscribe, and one relay from an outbox.
//
// Delivery. Two paths feed one `ingest`: the outbox's push (Postgres LISTEN/NOTIFY: the row is read by its exact id) and a
// sweep that re-reads recent rows (lost notification, dropped LISTEN, late commit). A row is delivered once: `seen` remembers ids.
// Nothing is read while nobody is connected. Whoever arrives first waits for one read of the last seconds, taken in before anybody
// hears the hub; from then on it follows the outbox, until every transaction open when the last one left has had time to commit.
//
// Late rows. Ids are handed out before the commit, so a row can appear after others with a higher id. Who is away at that moment and
// resumes from a higher id would not find it in the replay: those rows are kept for a while and sent on resume, before the replay.
//
// Hot path. An event is serialised ONCE into a frame string and handed to Bun's native pub/sub (`server.publish`), which fans it
// out to every subscribed socket in native code: the JavaScript cost of an event is independent of how many sockets listen, and
// no socket ever triggers a database query. Heartbeats work the same way (one publish for all). Session checks are one batched
// call, never one per socket. A slow client is closed by Bun's backpressure limit and resumes from its last id.
//
// Access. A subscription is authorised when it is made, so whoever loses access would go on hearing it. The application says so with
// an `accessChanged` event, in the transaction of the change: the hub closes the connections of those people and they come back at
// once through the whole door again (session, administrator flag, every channel), resuming where they stopped.
//
// Cut now. `disconnect` closes the sockets of a person or a session on the spot, and `revalidate` asks `canSubscribe` again of what
// they hear. Both are for this instance only: with several, every one must be told (the outbox's `accessChanged` reaches all).
// A cut is remembered for a while, so a handshake that was already being authenticated when it was made is closed when it opens.
//
// Resume. A client that reconnects sends the last id it saw and the server replays the channel from there, then continues live.
// While the replay is read, events keep arriving in a small per-channel ring; right after the read, in one synchronous step, the
// socket is sent the replay and the ring's tail and joins the native topic, so nothing falls in the gap and nothing is reordered.
// When the replay cannot be trusted (first subscription, rows trimmed, too many to send) the answer says `resync`.

export interface HubLimits {
  maxConnections: number;
  maxConnectionsPerIp: number;
  /** Channels one connection may hear at the same time. */
  maxSubscriptionsPerConnection: number;
  /**
   * Frames a connection may send in a burst, and how many it earns back per second. A reconnect asks for every channel at once, so
   * when only `maxSubscriptionsPerConnection` is given the burst grows with it.
   */
  messageBurst: number;
  messagesPerSecond: number;
  /** Events kept per active channel while a replay is being read; more arrive than this and that subscribe says `resync`. */
  ringSize: number;
  /** An event whose payload is bigger than this goes out with an empty payload (the screen reads HTTP). */
  maxPayloadBytes: number;
  /** Unsent bytes a socket may hold before the server drops it (a client that cannot keep up). */
  backpressureBytes: number;
  maxReplay: number;
}

export const DEFAULT_HUB_LIMITS: HubLimits = {
  maxConnections: 10_000,
  maxConnectionsPerIp: 20,
  maxSubscriptionsPerConnection: MAX_SUBSCRIPTIONS_PER_CONNECTION,
  messageBurst: 40,
  messagesPerSecond: 4,
  ringSize: 256,
  maxPayloadBytes: 8 * 1024,
  backpressureBytes: 512 * 1024,
  maxReplay: 200,
};

/** Who opened the socket, as the auth hook resolved it. */
export interface Principal extends Viewer {
  /**
   * Identifies the session behind the connection, for the batched session check. Absent: no re-check. A number is accepted
   * (numeric database ids) and handled as its decimal text: `checkSessions` always receives and returns strings.
   */
  sessionId?: string | number;
}

export interface HubOptions {
  outbox: Outbox;
  channels: ChannelRegistry;
  /** Resolves the caller from the handshake (cookie, token). Null: anonymous (token channels still work). Throwing: 503. */
  authenticate?: (request: Request) => Promise<Principal | null> | Principal | null;
  /**
   * One call for every signed-in socket due a check (every `sessionCheckMs`, default 60 s): receives the distinct session ids
   * (as text) and returns the ones still alive; the sockets of the others are closed with `SessionEnded`. This batch is also
   * the place to refresh "last seen" for the sessions it lists (one `UPDATE ... WHERE id = ANY($1)`), because a socket that
   * stays open for hours makes no HTTP request: without it the session would look idle. A throw keeps every socket and the
   * check is retried next round; sockets without a `sessionId` are never listed.
   */
  checkSessions?: (sessionIds: string[]) => Promise<ReadonlySet<string>>;
  /** Origins a handshake may come from. A handshake with an Origin not listed is refused (403). Required: no implicit trust. */
  allowedOrigins: readonly string[];
  /** Client address for the per-IP cap (read the proxy header here). Default: the socket address. */
  clientIp?: (request: Request, server: Server<ConnectionData>) => string | null;
  path?: string;
  limits?: Partial<HubLimits>;
  /** Re-reads recent rows this often: the safety net behind the push path. */
  sweepMs?: number;
  /** Housekeeping tick: heartbeats, session checks. */
  tickMs?: number;
  heartbeatMs?: number;
  sessionCheckMs?: number;
  /** Seconds of history the sweep re-reads; must exceed how long a transaction may run. */
  sweepWindowSeconds?: number;
  /** How long the outbox may take to answer one read. A handshake that waits for a longer one gets a 503, and a subscription `unavailable`: both try again. */
  readTimeoutMs?: number;
  /** Structured error sink; keys are fixed (`realtime_relay_failed`, `realtime_subscribe_failed`, ...). */
  onError?: (event: string, error: unknown) => void;
  now?: () => number;
}

/** Who a cut reaches: every connection of one person, or every connection of one session (never both, never neither). */
export type ConnectionMatch =
  | { userId: string | number; sessionId?: never }
  | { sessionId: string | number; userId?: never };

/** What a person is now, when it changed together with the access (the connection keeps what it opened with otherwise). */
export interface ViewerUpdate {
  isAdmin?: boolean;
}

export interface ConnectionData {
  id: number;
  ip: string;
  viewer: Viewer;
  sessionId: string | null;
  /** How many access changes the hub had seen when this handshake began to be authenticated. */
  accessSeq: number;
  /**
   * Channels of this connection, registered or still being authorised. Created on the first subscribe (an idle socket costs no map)
   * and counted toward the cap in both states, so a burst of subscribes cannot slip past it. Leaving and asking again makes another
   * entry: an answer that arrives late for the old one finds out that it is no longer the one in the map.
   */
  channels: Map<string, { isRegistered: boolean }> | null;
  tokens: number;
  tokensAt: number;
}

type Socket = ServerWebSocket<ConnectionData>;

interface RingEntry {
  seq: number;
  id: string;
  frame: string;
}

/** Rows a resume by id could step over. */
interface LateRows {
  entries: { id: string; frame: string; at: number }[];
  /** When the list last lost one for lack of room: until it is old, who resumes is told to resync. */
  cutAt: number;
}

interface ChannelState {
  members: number;
  /** Events ingested on this channel so far; the ring holds the last `ringSize` of them. */
  seq: number;
  ring: RingEntry[];
}

const HEARTBEAT_TOPIC = "\u0000heartbeat";
const HEARTBEAT_FRAME = '{"type":"heartbeat"}';
/** How long delivered ids, late rows and cuts are remembered, at least: a longer sweep window stretches it. */
const SEEN_KEPT_MS = 120_000;
/** Kept by all channels together; over this, the ones kept for longest are given up and their channels say `resync`. */
const MAX_LATE_ROWS = 5_000;
/** Ids are decimal strings without leading zeros. */
const isAfter = (id: string, other: string) =>
  id.length === other.length ? id > other : id.length > other.length;

export function createRealtimeHub(options: HubOptions) {
  const limits = { ...DEFAULT_HUB_LIMITS, ...options.limits };
  if (options.limits?.messageBurst === undefined)
    limits.messageBurst = Math.max(limits.messageBurst, limits.maxSubscriptionsPerConnection * 2);
  const now = options.now ?? Date.now;
  const sweepMs = options.sweepMs ?? 2_000;
  const tickMs = options.tickMs ?? 5_000;
  const heartbeatMs = options.heartbeatMs ?? HEARTBEAT_SECONDS * 1_000;
  const sessionCheckMs = options.sessionCheckMs ?? 60_000;
  const sweepWindowSeconds = options.sweepWindowSeconds ?? 30;
  // An id forgotten while the sweep still reads its row would be delivered again.
  const keptMs = Math.max(SEEN_KEPT_MS, sweepWindowSeconds * 1_000 + 60_000);
  const readTimeoutMs = options.readTimeoutMs ?? 5_000;
  const path = options.path ?? DEFAULT_REALTIME_PATH;
  const { outbox, channels: registry } = options;
  const report = (event: string, error: unknown) => options.onError?.(event, error);

  let server: Server<ConnectionData> | undefined;
  const connections = new Set<Socket>();
  const perIp = new Map<string, number>();
  const active = new Map<string, ChannelState>();
  const seen = new Map<string, number>();
  /** The last access change of each person: a handshake that was being authenticated at that moment is already out of date. */
  const accessChanges = new Map<string, { seq: number; at: number }>();
  /** Like `accessChanges`, for `disconnect`: `user:<id>` or `session:<id>`. */
  const cuts = new Map<string, { seq: number; at: number }>();
  let accessSeq = 0;
  const late = new Map<string, LateRows>();
  let lateCount = 0;
  /** The highest id that a client may have: delivered, or given as the cursor of a subscription. */
  let highestId = "0";
  /** Every row from here on is taken in. Nobody is let in before that. */
  let isFollowing = false;
  let starting: Promise<boolean> | null = null;
  let sweeping: Promise<void> | null = null;
  let emptyAt = 0;
  /** Open sockets and handshakes still being answered: both count toward the caps. */
  let places = 0;
  let nextConnectionId = 1;
  let isStopped = false;
  let relayChain: Promise<void> = Promise.resolve();
  let unlisten: (() => Promise<void> | void) | undefined;
  let sweepTimer: ReturnType<typeof setInterval> | undefined;
  let tickTimer: ReturnType<typeof setInterval> | undefined;
  let nextHeartbeatAt = now() + heartbeatMs;
  let nextSessionCheckAt = now() + sessionCheckMs;
  let published = 0;

  const send = (ws: Socket, message: ServerMessage): void => {
    // 0 means the frame was dropped: the client is not keeping up, so it reconnects and resumes instead of missing events.
    if (ws.send(JSON.stringify(message)) === 0) ws.close(CloseCode.TryAgainLater, "slow consumer");
  };

  /** The event frame, built once per row: the payload is serialised a single time whatever the audience size. */
  function frameOf(row: OutboxRow): string {
    let payload = JSON.stringify(row.payload ?? {});
    if (payload.length > limits.maxPayloadBytes) payload = "{}";
    return `{"type":"event","channel":${JSON.stringify(row.channel)},"id":"${row.id}","event":${JSON.stringify(row.event)},"payload":${payload},"at":"${row.createdAt}"}`;
  }

  function takePlace(ip: string): void {
    places += 1;
    perIp.set(ip, (perIp.get(ip) ?? 0) + 1);
  }

  function leavePlace(ip: string): void {
    places -= 1;
    if (places === 0) emptyAt = now();
    const remaining = (perIp.get(ip) ?? 1) - 1;
    if (remaining <= 0) perIp.delete(ip);
    else perIp.set(ip, remaining);
  }

  function dropChangedAccess(payload: unknown): void {
    const { userIds } = (payload ?? {}) as { userIds?: unknown };
    if (!Array.isArray(userIds)) return;
    const changed = new Set(userIds.map(String));
    accessSeq += 1;
    for (const userId of changed) accessChanges.set(userId, { seq: accessSeq, at: now() });
    for (const ws of Array.from(connections))
      if (ws.data.viewer.userId !== null && changed.has(String(ws.data.viewer.userId)))
        ws.close(CloseCode.AccessChanged, "access changed");
  }

  function keepLate(row: OutboxRow): void {
    let rows = late.get(row.channel);
    if (!rows) late.set(row.channel, (rows = { entries: [], cutAt: 0 }));
    rows.entries.push({ id: row.id, frame: frameOf(row), at: now() });
    lateCount += 1;
    if (rows.entries.length > limits.maxReplay) {
      rows.entries.shift();
      lateCount -= 1;
      rows.cutAt = now();
    }
    for (const [channel, { entries }] of late) {
      if (lateCount <= MAX_LATE_ROWS) break;
      lateCount -= entries.length;
      late.delete(channel);
      late.set(channel, { entries: [], cutAt: now() });
    }
  }

  /** Hands one row to every socket subscribed to its channel. Public: the benchmark and tests feed it directly. */
  function ingest(row: OutboxRow): void {
    if (seen.has(row.id)) return;
    seen.set(row.id, now());
    if (row.channel === ACCESS_CHANGED_CHANNEL) return dropChangedAccess(row.payload);
    const isLate = !isAfter(row.id, highestId);
    if (!isLate) highestId = row.id;
    // Before the hub follows the outbox, the order in which the rows committed is not known.
    if (isLate || !isFollowing) keepLate(row);
    const state = active.get(row.channel);
    if (!state) return;
    const frame = frameOf(row);
    state.seq += 1;
    state.ring.push({ seq: state.seq, id: row.id, frame });
    if (state.ring.length > limits.ringSize) state.ring.shift();
    published += 1;
    server?.publish(row.channel, frame);
  }

  const enqueue = (work: () => Promise<void>) => {
    relayChain = relayChain
      .then(work)
      .catch((error: unknown) => report("realtime_relay_failed", error));
  };

  /** One that never answers would hold back all the others, and who waits for them. */
  async function answerOf<T>(read: Promise<T>): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const expired = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("the outbox did not answer")), readTimeoutMs);
    });
    try {
      return await Promise.race([read, expired]);
    } finally {
      clearTimeout(timer);
    }
  }

  /** Takes in every row of the last seconds, also when they are more than one page. */
  async function readLastSeconds(): Promise<void> {
    let last = "0";
    while (!isStopped) {
      const page = await answerOf(outbox.readRecent(sweepWindowSeconds, last));
      const next = page.at(-1)?.id;
      // An outbox that knows no pages answers the same one again.
      if (next === undefined || !isAfter(next, last)) return;
      page.forEach(ingest);
      last = next;
    }
  }

  /**
   * Nobody is connected to hear what this takes in. It ends before any handshake that waits for it is authenticated, so an access
   * change it leaves out is one that the authentication already sees. False when the outbox fails: the next handshake tries again.
   */
  const startFollowing = (): Promise<boolean> =>
    readLastSeconds()
      .then(
        () => (isFollowing = true),
        (error: unknown) => {
          report("realtime_catch_up_failed", error);
          return false;
        },
      )
      .finally(() => (starting = null));

  const onNotify = (id: string) => {
    if (!(isFollowing || starting) || !/^\d{1,19}$/.test(id)) return;
    enqueue(async () => {
      const row = isStopped ? null : await answerOf(outbox.readById(id));
      if (row) ingest(row);
    });
  };

  const sweep = () => {
    const cutoff = now() - keptMs;
    for (const [id, at] of seen) if (at < cutoff) seen.delete(id);
    for (const [channel, rows] of late) {
      const kept = rows.entries.filter((entry) => entry.at >= cutoff);
      lateCount -= rows.entries.length - kept.length;
      rows.entries = kept;
      if (rows.entries.length === 0 && rows.cutAt < cutoff) late.delete(channel);
    }
    for (const [userId, { at }] of accessChanges) if (at < cutoff) accessChanges.delete(userId);
    for (const [key, { at }] of cuts) if (at < cutoff) cuts.delete(key);
    if (places === 0 && now() - emptyAt > sweepWindowSeconds * 1_000) isFollowing = false;
    // Not in the relay's queue, where a long one would hold back the events that are arriving.
    if (isFollowing)
      sweeping ??= readLastSeconds()
        .catch((error: unknown) => report("realtime_relay_failed", error))
        .finally(() => (sweeping = null));
  };

  /** Where the outbox stands and how this channel's events after `after` look. */
  async function readPosition(
    channel: string,
    after: string | undefined,
  ): Promise<{ cursor: string; resync: boolean; replay: OutboxRow[] }> {
    const position = await outbox.position();
    const latest = BigInt(position.latest);
    // The last id handed out may belong to a transaction still open: who resumed from it would never get that row.
    const cursor = position.newest === undefined ? position.latest : (position.newest ?? "0");
    if (after === undefined) return { cursor, resync: true, replay: [] };
    const last = BigInt(after);
    // Rows between `after` and the oldest one still kept were trimmed (or never committed): the client cannot trust its state.
    const oldest = position.oldest === null ? null : BigInt(position.oldest);
    const mayHaveGap = last > latest || (last < latest && (oldest === null || last + 1n < oldest));
    if (mayHaveGap) return { cursor, resync: true, replay: [] };
    const rows = await outbox.readChannelAfter(channel, after, limits.maxReplay + 1);
    if (rows.length > limits.maxReplay) return { cursor, resync: true, replay: [] };
    return { cursor, resync: false, replay: rows };
  }

  function detach(ws: Socket, channel: string): void {
    const entry = ws.data.channels?.get(channel);
    if (!entry) return;
    ws.data.channels?.delete(channel);
    if (!entry.isRegistered) return;
    ws.unsubscribe(channel);
    const state = active.get(channel);
    if (state && --state.members <= 0) active.delete(channel);
  }

  async function subscribe(ws: Socket, channel: string, after?: string): Promise<void> {
    if (ws.readyState !== 1) return;
    const refuse = (code: ErrorCode) => send(ws, { type: "error", code, channel });
    const parsed = registry.parse(channel);
    // Events are written under the name the format builds: another spelling of the same key would never hear one.
    if (parsed === null || registry.declaration(parsed.kind)?.format.name(parsed.key) !== channel)
      return refuse(ErrorCode.Forbidden);
    const data = ws.data;
    const mine = (data.channels ??= new Map());
    const known = mine.get(channel);
    if (!known && mine.size >= limits.maxSubscriptionsPerConnection)
      return refuse(ErrorCode.TooManySubscriptions);
    const entry = known ?? { isRegistered: false };
    if (!known) mine.set(channel, entry);
    /** The socket is open and did not leave the channel while this was waiting. */
    const isCurrent = () => ws.readyState === 1 && mine.get(channel) === entry;
    try {
      const allowed = await registry.canSubscribe(data.viewer, parsed);
      if (!isCurrent()) return;
      if (!allowed) {
        // A subscription that is no longer allowed (access was revoked) stops receiving.
        detach(ws, channel);
        return refuse(ErrorCode.Forbidden);
      }
      // The channel is made active BEFORE the replay is read, so events committed meanwhile land in its ring.
      let state = active.get(channel);
      if (!state) {
        state = { members: 0, seq: 0, ring: [] };
        active.set(channel, state);
      }
      const startSeq = state.seq;
      if (!entry.isRegistered) {
        entry.isRegistered = true;
        state.members += 1;
      } else ws.unsubscribe(channel);
      const position = await answerOf(readPosition(channel, after));
      if (!isCurrent()) return;
      let resync = position.resync;
      const arrived = state.seq - startSeq;
      // More events arrived than the ring holds: the gap cannot be closed from memory.
      if (arrived > state.ring.length) resync = true;
      const highestBefore = highestId;
      if (isAfter(position.cursor, highestId)) highestId = position.cursor;
      const kept = after === undefined ? undefined : late.get(channel);
      if (kept && kept.cutAt >= now() - keptMs) resync = true;
      const missed = (kept?.entries ?? []).filter((entry) => isAfter(after ?? "0", entry.id));
      const frames = [...missed.map((entry) => entry.frame), ...position.replay.map(frameOf)];
      // More than the socket may hold unsent: it would be closed, and come back for the same again.
      if (frames.reduce((sum, { length }) => sum + length, 0) > limits.backpressureBytes / 2)
        resync = true;
      const sentIds = new Set(resync ? [] : [...missed, ...position.replay].map(({ id }) => id));
      send(ws, { type: "subscribed", channel, cursor: position.cursor, resync });
      if (!resync) {
        for (const frame of frames) ws.send(frame);
        // Replayed rows count as delivered: ingest marks them seen (a later sweep cannot publish them again) and, when the push path
        // had not reached them yet, hands them to the channel's other members. This socket joins the topic after. A row that is
        // neither new to the hub nor inside the sweep's window was delivered, or read over HTTP, long ago: only this socket missed it.
        const oldest = now() - sweepWindowSeconds * 1_000;
        for (const row of position.replay)
          if (isAfter(row.id, highestBefore) || Date.parse(row.createdAt) >= oldest) ingest(row);
      }
      for (const entry of state.ring)
        if (entry.seq > startSeq && !sentIds.has(entry.id)) ws.send(entry.frame);
      ws.subscribe(channel);
    } catch (error) {
      report("realtime_subscribe_failed", error);
      if (isCurrent()) {
        detach(ws, channel);
        refuse(ErrorCode.Unavailable);
      }
    }
  }

  /** The test of one `ConnectionMatch`, and the key under which a cut of it is remembered. */
  function matcherOf(match: ConnectionMatch, caller: string) {
    const userId = match.userId == null ? null : String(match.userId);
    const sessionId = match.sessionId == null ? null : String(match.sessionId);
    // An id that came out undefined must not become "everybody" or "nobody" without a word.
    if ((userId === null) === (sessionId === null) || userId === "" || sessionId === "")
      throw new TypeError(`${caller} needs exactly one of userId or sessionId, with a value`);
    return userId !== null
      ? {
          key: `user:${userId}`,
          test: (data: ConnectionData) =>
            data.viewer.userId !== null && String(data.viewer.userId) === userId,
        }
      : {
          key: `session:${sessionId}`,
          test: (data: ConnectionData) => data.sessionId === sessionId,
        };
  }

  /** A cut made after this handshake began to be authenticated: what it resolved may be what the cut took away. */
  function wasCut(data: ConnectionData): boolean {
    const { userId } = data.viewer;
    const keys = [
      userId === null ? null : `user:${userId}`,
      data.sessionId === null ? null : `session:${data.sessionId}`,
    ];
    return keys.some((key) => key !== null && (cuts.get(key)?.seq ?? 0) > data.accessSeq);
  }

  /** Closes, now, every connection of the person or session; they hear nothing from here on. Returns how many it closed. */
  function disconnect(match: ConnectionMatch): number {
    const { key, test } = matcherOf(match, "disconnect");
    accessSeq += 1;
    cuts.set(key, { seq: accessSeq, at: now() });
    let closed = 0;
    for (const ws of Array.from(connections)) {
      if (ws.readyState !== 1 || !test(ws.data)) continue;
      // Out of every topic first: an event published before the socket finishes closing must not reach it.
      if (ws.data.channels)
        for (const channel of Array.from(ws.data.channels.keys())) detach(ws, channel);
      ws.close(CloseCode.SessionEnded, "session ended");
      closed += 1;
    }
    return closed;
  }

  /** One subscription asked again. True when it was taken away. */
  async function recheck(ws: Socket, channel: string, entry: { isRegistered: boolean }) {
    const parsed = registry.parse(channel);
    let code: ErrorCode | null = ErrorCode.Forbidden;
    try {
      if (parsed !== null && (await registry.canSubscribe(ws.data.viewer, parsed))) code = null;
    } catch (error) {
      report("realtime_revalidate_failed", error);
      // Not known to be allowed: out, and the client asks again.
      code = ErrorCode.Unavailable;
    }
    // Left, or asked for again, while this was waiting: that one has its own check.
    if (code === null || ws.readyState !== 1 || ws.data.channels?.get(channel) !== entry)
      return false;
    detach(ws, channel);
    send(ws, { type: "error", code, channel });
    return code === ErrorCode.Forbidden;
  }

  /**
   * Asks `canSubscribe` again of everything the person or session hears. What is no longer allowed is dropped and answered
   * `forbidden`; what still is stays as it was, without a new subscription and without missing an event. Resolves with how many
   * were dropped, and from then on none of them hears anything.
   */
  async function revalidate(match: ConnectionMatch, update?: ViewerUpdate): Promise<number> {
    const { test } = matcherOf(match, "revalidate");
    const checks: Promise<boolean>[] = [];
    for (const ws of Array.from(connections)) {
      if (ws.readyState !== 1 || !test(ws.data)) continue;
      if (update?.isAdmin !== undefined)
        ws.data.viewer = { ...ws.data.viewer, isAdmin: update.isAdmin };
      for (const [channel, entry] of ws.data.channels ?? [])
        checks.push(recheck(ws, channel, entry));
    }
    return (await Promise.all(checks)).filter(Boolean).length;
  }

  const takeToken = (data: ConnectionData): boolean => {
    const at = now();
    data.tokens = Math.min(
      limits.messageBurst,
      data.tokens + ((at - data.tokensAt) / 1000) * limits.messagesPerSecond,
    );
    data.tokensAt = at;
    if (data.tokens < 1) return false;
    data.tokens -= 1;
    return true;
  };

  const websocket: WebSocketHandler<ConnectionData> = {
    maxPayloadLength: MAX_CLIENT_MESSAGE_BYTES,
    idleTimeout: 60,
    sendPings: true,
    backpressureLimit: limits.backpressureBytes,
    closeOnBackpressureLimit: true,
    perMessageDeflate: false,
    open(ws) {
      if (isStopped) {
        ws.close(CloseCode.GoingAway, "shutting down");
        return;
      }
      const { userId } = ws.data.viewer;
      const change = userId === null ? undefined : accessChanges.get(String(userId));
      if (change && change.seq > ws.data.accessSeq) {
        ws.close(CloseCode.AccessChanged, "access changed");
        return;
      }
      if (wasCut(ws.data)) {
        ws.close(CloseCode.SessionEnded, "session ended");
        return;
      }
      connections.add(ws);
      ws.subscribe(HEARTBEAT_TOPIC);
      send(ws, {
        type: "hello",
        heartbeatSeconds: Math.round(heartbeatMs / 1000),
        authenticated: ws.data.viewer.userId !== null,
      });
    },
    message(ws, raw) {
      if (!takeToken(ws.data)) {
        send(ws, { type: "error", code: ErrorCode.RateLimited });
        ws.close(CloseCode.PolicyViolation, "too many messages");
        return;
      }
      const message = typeof raw === "string" ? parseClientMessage(raw) : null;
      if (message === null) {
        send(ws, { type: "error", code: ErrorCode.InvalidMessage });
        return;
      }
      if (message.type === "ping") send(ws, { type: "pong" });
      else if (message.type === "unsubscribe") {
        detach(ws, message.channel);
        send(ws, { type: "unsubscribed", channel: message.channel });
      } else void subscribe(ws, message.channel, message.after);
    },
    close(ws) {
      connections.delete(ws);
      if (ws.data.channels)
        for (const channel of Array.from(ws.data.channels.keys())) detach(ws, channel);
      leavePlace(ws.data.ip);
    },
  };

  /** The HTTP side of the handshake. Returns a Response to refuse, `undefined` once upgraded, `null` for another path. */
  async function upgrade(
    request: Request,
    bunServer: Server<ConnectionData>,
  ): Promise<Response | undefined | null> {
    server = bunServer;
    if (new URL(request.url).pathname !== path) return null;
    if (request.headers.get("upgrade")?.toLowerCase() !== "websocket")
      return new Response("Upgrade required", { status: 426 });
    // A browser always sends Origin on a handshake and cookies ride along cross-site, so a foreign page must not get in.
    const origin = request.headers.get("origin");
    if (origin !== null && !options.allowedOrigins.includes(origin))
      return new Response("Origin not allowed", { status: 403 });
    if (isStopped || places >= limits.maxConnections)
      return new Response("Busy", { status: 503, headers: { "Retry-After": "5" } });
    const ip = options.clientIp
      ? (options.clientIp(request, bunServer) ?? "unknown")
      : (bunServer.requestIP(request)?.address ?? "unknown");
    if ((perIp.get(ip) ?? 0) >= limits.maxConnectionsPerIp)
      return new Response("Too many connections", {
        status: 429,
        headers: { "Retry-After": "10" },
      });
    // Taken before the wait below: handshakes that arrive together would all find the same free place.
    takePlace(ip);
    if (!isFollowing && !(await (starting ??= startFollowing()))) {
      leavePlace(ip);
      return new Response("Unavailable", { status: 503, headers: { "Retry-After": "5" } });
    }
    const seqBefore = accessSeq;
    let principal: Principal | null = null;
    if (options.authenticate) {
      try {
        principal = await options.authenticate(request);
      } catch (error) {
        leavePlace(ip);
        report("realtime_authenticate_failed", error);
        return new Response("Unavailable", { status: 503 });
      }
    }
    const data: ConnectionData = {
      id: nextConnectionId++,
      ip,
      viewer: principal
        ? { userId: principal.userId, isAdmin: principal.isAdmin }
        : { userId: null, isAdmin: false },
      sessionId: principal?.sessionId == null ? null : String(principal.sessionId),
      accessSeq: seqBefore,
      channels: null,
      tokens: limits.messageBurst,
      tokensAt: now(),
    };
    if (!bunServer.upgrade(request, { data })) {
      leavePlace(ip);
      return new Response("Upgrade failed", { status: 400 });
    }
    return undefined;
  }

  /** One heartbeat publish for everyone, and one batched session check: neither scales with a per-socket query. */
  async function tick(): Promise<void> {
    const at = now();
    if (at >= nextHeartbeatAt) {
      nextHeartbeatAt = at + heartbeatMs;
      server?.publish(HEARTBEAT_TOPIC, HEARTBEAT_FRAME);
    }
    if (options.checkSessions && at >= nextSessionCheckAt) {
      nextSessionCheckAt = at + sessionCheckMs;
      const bySession = new Map<string, Socket[]>();
      for (const ws of connections) {
        const id = ws.data.sessionId;
        if (id === null || ws.readyState !== 1) continue;
        const list = bySession.get(id);
        if (list) list.push(ws);
        else bySession.set(id, [ws]);
      }
      if (bySession.size === 0) return;
      try {
        const alive = await options.checkSessions([...bySession.keys()]);
        for (const [id, sockets] of bySession)
          if (!alive.has(id))
            for (const ws of sockets) ws.close(CloseCode.SessionEnded, "session ended");
      } catch (error) {
        // The database blinked: keep the sockets and ask again next round.
        report("realtime_session_check_failed", error);
      }
    }
  }

  return {
    websocket,
    upgrade,
    ingest,
    disconnect,
    revalidate,
    /** Starts the push listener, the sweep and the tick. */
    async start(bunServer?: Server<ConnectionData>) {
      if (bunServer) server = bunServer;
      if (outbox.listen) {
        try {
          const subscription = await outbox.listen(onNotify);
          unlisten = () => subscription.unlisten();
        } catch (error) {
          // The sweep keeps delivery going without it.
          report("realtime_listen_failed", error);
        }
      }
      sweepTimer = setInterval(sweep, sweepMs);
      tickTimer = setInterval(() => void tick(), tickMs);
    },
    /** Tells every client to go (they reconnect elsewhere), stops the timers and the listener. */
    async stop() {
      isStopped = true;
      clearInterval(sweepTimer);
      clearInterval(tickTimer);
      for (const ws of Array.from(connections)) ws.close(CloseCode.GoingAway, "shutting down");
      await unlisten?.();
      await Promise.all([relayChain, sweeping]);
    },
    /** For diagnostics and tests. */
    stats: () => ({
      connections: connections.size,
      channels: active.size,
      published,
      seen: seen.size,
    }),
    sweep,
    tick,
    /** Waits until the relay has processed everything queued so far (tests). */
    idle: () => Promise.all([relayChain, sweeping]),
  };
}

export type RealtimeHub = ReturnType<typeof createRealtimeHub>;

// The realtime protocol shared by the server (Bun.serve WebSocket) and every client. JSON text frames only. This file is the
// only part of the package a client imports (`@tropicalhub/kit-realtime/protocol`): no server code rides along.
//
// Client to server: `subscribe` (with `after`, the last event id seen on that channel, to resume), `unsubscribe`, `ping`.
// Server to client: `hello`, `subscribed`, `unsubscribed`, `event`, `error`, `heartbeat`, `pong`.
// Events carry little: what a screen needs to reconcile, never sensitive data. The screen reads the full state over HTTP.

export const DEFAULT_REALTIME_PATH = "/realtime";
/** Client frames are tiny (a channel name and an id); anything bigger is refused. */
export const MAX_CLIENT_MESSAGE_BYTES = 1024;
/** The server sends `heartbeat` this often; a client that hears nothing for twice as long treats the socket as dead. */
export const HEARTBEAT_SECONDS = 20;
/** The default of `HubLimits.maxSubscriptionsPerConnection`. */
export const MAX_SUBSCRIPTIONS_PER_CONNECTION = 16;

/** WebSocket close codes the server uses on purpose. */
export const CloseCode = {
  GoingAway: 1001,
  PolicyViolation: 1008,
  TryAgainLater: 1013,
  /** The session behind the connection ended (sign-out, expiry): reconnect and the visitor is anonymous again. */
  SessionEnded: 4401,
  /** What the person may hear changed: reconnect at once, and every channel is authorised again. */
  AccessChanged: 4403,
} as const;

export const ErrorCode = {
  /** Not allowed, or the thing does not exist: both answer the same so ids cannot be probed. */
  Forbidden: "forbidden",
  InvalidMessage: "invalid_message",
  RateLimited: "rate_limited",
  TooManySubscriptions: "too_many_subscriptions",
  Unavailable: "unavailable",
} as const;
export type ErrorCode = (typeof ErrorCode)[keyof typeof ErrorCode];

export type ClientMessage =
  | { type: "subscribe"; channel: string; after?: string }
  | { type: "unsubscribe"; channel: string }
  | { type: "ping" };

export interface EventMessage {
  type: "event";
  channel: string;
  /** Outbox id as a decimal string (bigint). Compare with `compareEventIds`. */
  id: string;
  event: string;
  payload: unknown;
  /** ISO UTC. */
  at: string;
}

export type ServerMessage =
  | {
      type: "hello";
      heartbeatSeconds: number;
      /** True when the connection resolved to a person (account channels are allowed). */
      authenticated: boolean;
    }
  | {
      type: "subscribed";
      channel: string;
      /** Last outbox id known when subscribing: the baseline for the next `after`. */
      cursor: string;
      /**
       * True when the client cannot trust what it has: first subscription (no `after`), or events may have been trimmed.
       * Fetch the state over HTTP now; replayed events (if any) follow right after this message.
       */
      resync: boolean;
    }
  | { type: "unsubscribed"; channel: string }
  | EventMessage
  | { type: "error"; code: ErrorCode; channel?: string }
  | { type: "heartbeat" }
  | { type: "pong" };

// --- channel formats --------------------------------------------------------------------------------------------------

const TOKEN = /^[A-Za-z0-9_-]{20,200}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const IDENTIFIER = /^[A-Za-z0-9_-]{1,64}$/;
const NUMERIC_ID = /^[1-9]\d{0,9}$/;

export interface KeyShape {
  test(key: string): boolean;
  normalize?(key: string): string;
}

/** How the key inside a channel name looks, and how it is normalised (a UUID is lower-cased). */
export const KEY_SHAPES = {
  /** An unguessable secret (20 to 200 URL-safe characters): knowing it is the credential. */
  token: { test: (key: string) => TOKEN.test(key) },
  uuid: { test: (key: string) => UUID.test(key), normalize: (key: string) => key.toLowerCase() },
  /** A public reference such as an order number (`ABC-1234`): 1 to 64 letters, digits, dash or underscore. Case is kept. */
  identifier: { test: (key: string) => IDENTIFIER.test(key) },
  /** A positive integer id of up to ten digits. */
  id: { test: (key: string) => NUMERIC_ID.test(key) },
} as const satisfies Record<string, KeyShape>;
export type KeyShapeName = keyof typeof KEY_SHAPES;

type EventMap = Record<string, unknown>;

export interface ChannelFormatSpec<Events extends EventMap> {
  /** A short unique name for the kind of channel (`order`, `cart`). */
  kind: string;
  /** The text before the key, ending in `:` by convention (`order:`). */
  prefix: string;
  suffix?: string;
  key: KeyShapeName | KeyShape;
  /** The events that circulate on the channel; each must be a key of the `Events` type argument. */
  events: readonly (keyof Events & string)[];
}

/**
 * The shape of one kind of channel, declared once and shared by the server (parse and authorise) and the screens (build the
 * name, type the payloads). The type argument is the event name -> payload map:
 * `defineChannelFormat<{ "order.paid": { number: string } }>({ kind: "order", prefix: "order:", key: "token", events: ["order.paid"] })`.
 */
export interface ChannelFormat<Events extends EventMap = EventMap> {
  readonly kind: string;
  readonly prefix: string;
  readonly suffix: string;
  readonly events: readonly (keyof Events & string)[];
  /** The channel name for a key, normalised (the only way a screen or a writer of events should write one). */
  name(key: string | number): string;
  /** The key inside a channel name of this kind; null when the name is not of this kind or the key is malformed. */
  parse(channel: string): string | null;
  /** Type only: the payload of each event. Never read at runtime. */
  readonly payloads?: Events;
}

export function defineChannelFormat<Events extends EventMap>(
  spec: ChannelFormatSpec<Events>,
): ChannelFormat<Events> {
  const who = `channel "${spec.kind}"`;
  if (!/^[a-z][a-z0-9-]{1,40}$/.test(spec.kind))
    throw new Error(`${who}: kind must be lowercase letters, digits and hyphens`);
  if (spec.prefix === "" && (spec.suffix ?? "") === "")
    throw new Error(`${who}: a prefix or a suffix is required so kinds cannot collide`);
  if (
    /\s/.test(spec.prefix + (spec.suffix ?? "")) ||
    (spec.prefix + (spec.suffix ?? "")).includes("\u0000")
  )
    throw new Error(`${who}: prefix and suffix cannot contain whitespace`);
  if (spec.events.length === 0) throw new Error(`${who}: declare at least one event`);
  const shape: KeyShape = typeof spec.key === "string" ? KEY_SHAPES[spec.key] : spec.key;
  if (!shape) throw new Error(`${who}: unknown key shape "${String(spec.key)}"`);
  const prefix = spec.prefix;
  const suffix = spec.suffix ?? "";
  return {
    kind: spec.kind,
    prefix,
    suffix,
    events: spec.events,
    name: (key) => `${prefix}${shape.normalize?.(String(key)) ?? key}${suffix}`,
    parse(channel) {
      if (channel.length > 200 || !channel.startsWith(prefix) || !channel.endsWith(suffix))
        return null;
      const key = channel.slice(prefix.length, channel.length - suffix.length);
      if (key === "" || !shape.test(key)) return null;
      return shape.normalize ? shape.normalize(key) : key;
    },
  };
}

/** The payload type of one event of a channel format. */
export type PayloadOf<Format extends ChannelFormat<any>, Name extends string> =
  Format extends ChannelFormat<infer Events>
    ? Name extends keyof Events
      ? Events[Name]
      : never
    : never;

/** The event names of a channel format. */
export type EventsOf<Format extends ChannelFormat<any>> =
  Format extends ChannelFormat<infer Events> ? keyof Events & string : never;

// --- event ids and frames ---------------------------------------------------------------------------------------------

const EVENT_ID = /^\d{1,19}$/;
export const isEventId = (value: unknown): value is string =>
  typeof value === "string" && EVENT_ID.test(value);

/** Numeric comparison of two event ids (strings, because a bigint does not fit a JSON number). */
export function compareEventIds(a: string, b: string): number {
  if (a.length !== b.length) return a.length < b.length ? -1 : 1;
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Server side: a frame from a client, or null when it is not one. */
export function parseClientMessage(text: string): ClientMessage | null {
  if (text.length > MAX_CLIENT_MESSAGE_BYTES) return null;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null) return null;
  const record = value as Record<string, unknown>;
  if (record.type === "ping") return { type: "ping" };
  if (typeof record.channel !== "string") return null;
  if (record.type === "unsubscribe") return { type: "unsubscribe", channel: record.channel };
  if (record.type !== "subscribe") return null;
  if (record.after === undefined) return { type: "subscribe", channel: record.channel };
  if (!isEventId(record.after)) return null;
  return { type: "subscribe", channel: record.channel, after: record.after };
}

const SERVER_TYPES = new Set([
  "hello",
  "subscribed",
  "unsubscribed",
  "event",
  "error",
  "heartbeat",
  "pong",
]);

/** Client side: a frame from the server, or null when it is not one (the client ignores it: forward compatible). */
export function parseServerMessage(text: string): ServerMessage | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null) return null;
  const record = value as Record<string, unknown>;
  if (typeof record.type !== "string" || !SERVER_TYPES.has(record.type)) return null;
  if (
    record.type === "event" &&
    (typeof record.channel !== "string" ||
      !isEventId(record.id) ||
      typeof record.event !== "string")
  )
    return null;
  if (
    record.type === "subscribed" &&
    (typeof record.channel !== "string" || !isEventId(record.cursor))
  )
    return null;
  return value as ServerMessage;
}

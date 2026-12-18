// An Events API payload (the same over Socket Mode and over HTTP) turned into what the kit acts on.
import { KIND_OF_CHANNEL_TYPE, normalizeMessage, type SlackMessage } from "./messages.ts";
import { isObject } from "./transport.ts";
import type { ConversationKind } from "./types.ts";

export type MessageChange = "created" | "edited" | "deleted";

export interface ParsedMessageEvent {
  type: "message";
  change: MessageChange;
  eventId: string | null;
  channelId: string;
  /** From `channel_type`; null when the event does not carry it. */
  kind: ConversationKind | null;
  /** The message as it is now (null for a deletion). */
  message: SlackMessage | null;
  /** The ts of the message the event is about. */
  ts: string;
  eventContext: string | null;
  /** The app the payload says it is for; null when it does not say. */
  apiAppId: string | null;
  isExternallyShared: boolean;
  /** One key per thing that happened: the same for a repeated delivery. */
  key: string;
}

export interface ParsedLifecycleEvent {
  type: "tokens_revoked" | "app_uninstalled";
  eventId: string | null;
  teamId: string | null;
  /** Slack user ids whose user tokens were revoked. */
  userIds: string[];
  /** Bot user ids whose bot tokens were revoked. */
  botUserIds: string[];
}

export type ParsedEvent = ParsedMessageEvent | ParsedLifecycleEvent;

/** Message subtypes that carry words from a person or an app. The rest (joins, topic changes) are not messages for the project. */
const DELIVERED_SUBTYPES = new Set(["thread_broadcast", "file_share", "me_message", "bot_message"]);

const text = (value: unknown): string | null =>
  typeof value === "string" && value !== "" ? value : null;
const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];

/** Null for anything the kit does not act on. */
export function parseEvent(payload: unknown): ParsedEvent | null {
  if (!isObject(payload) || payload.type !== "event_callback" || !isObject(payload.event))
    return null;
  const inner = payload.event;
  const eventId = text(payload.event_id);
  if (inner.type === "tokens_revoked" || inner.type === "app_uninstalled") {
    const tokens = isObject(inner.tokens) ? inner.tokens : {};
    return {
      type: inner.type,
      eventId,
      teamId: text(payload.team_id),
      userIds: strings(tokens.oauth),
      botUserIds: strings(tokens.bot),
    };
  }
  if (inner.type !== "message") return null;
  const channelId = text(inner.channel);
  if (!channelId) return null;
  const kind = KIND_OF_CHANNEL_TYPE[text(inner.channel_type) ?? ""] ?? null;
  const base = {
    type: "message" as const,
    eventId,
    channelId,
    kind,
    eventContext: text(payload.event_context),
    apiAppId: text(payload.api_app_id),
    isExternallyShared: payload.is_ext_shared_channel === true,
  };
  const subtype = text(inner.subtype);
  if (subtype === "message_deleted") {
    const ts = text(inner.deleted_ts);
    if (!ts) return null;
    return { ...base, change: "deleted", message: null, ts, key: `deleted:${channelId}:${ts}` };
  }
  if (subtype === "message_changed") {
    const message = normalizeMessage(inner.message, channelId);
    if (!message) return null;
    // An edit is identified by the message and the moment of the edit: a repeated delivery has both.
    return {
      ...base,
      change: "edited",
      message,
      ts: message.ts,
      key: `edited:${channelId}:${message.ts}:${message.editedTs ?? text(inner.event_ts) ?? ""}`,
    };
  }
  if (subtype !== null && !DELIVERED_SUBTYPES.has(subtype)) return null;
  const message = normalizeMessage(inner, channelId);
  if (!message) return null;
  return {
    ...base,
    change: "created",
    message,
    ts: message.ts,
    key: `created:${channelId}:${message.ts}`,
  };
}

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
  /**
   * From `channel_type`; null when the event does not carry it or says something its own id contradicts (a public channel whose id
   * starts with `D` or `G`, a direct message whose id starts with `C`): that conversation is judged as a private one, never as a
   * public one.
   */
  kind: ConversationKind | null;
  /** The message as it is now (null for a deletion). */
  message: SlackMessage | null;
  /** The ts of the message the event is about. */
  ts: string;
  eventContext: string | null;
  /**
   * The person the first entry of the envelope's `authorizations` names (Slack names one installation, not everybody). Only a hint
   * of whom to ask first who is in a private conversation: never believed, never a reason to deliver.
   */
  firstAuthorized: { teamId: string; userId: string } | null;
  /** The app the payload says it is for; null when it does not say. */
  apiAppId: string | null;
  /** The moment of the event on Slack's clock (`event_ts`), for ordering what arrives out of order. Null when absent. */
  eventTs: string | null;
  isExternallyShared: boolean;
  /** One key per thing that happened: the same for a repeated delivery. */
  key: string;
  /** An edit event whose message reads as before: Slack sends a parent again when a reply under it is deleted. */
  unchanged: boolean;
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

export type AccessReason =
  | "member_left"
  | "channel_left"
  | "converted_to_private"
  | "archived"
  | "deleted"
  | "channel_id_changed";

/** Somebody may no longer see a conversation (or its id changed). */
export interface ParsedAccessEvent {
  type: "access";
  reason: AccessReason;
  eventId: string | null;
  teamId: string | null;
  channelId: string;
  /** Who left, when the event says. */
  userId: string | null;
  /** The workspace of that person (the event's `team`, else the payload's `team_id`); null when neither says. A person is matched by both. */
  userTeamId: string | null;
  /**
   * False when the event's own name says the conversation is a public channel (`channel_*`), and for a conversion to private (the
   * channel WAS public: its id is no secret); anything else is taken as private.
   */
  private: boolean;
  /** For `channel_id_changed`: the id the conversation has now. */
  newChannelId: string | null;
}

export type ParsedEvent = ParsedMessageEvent | ParsedLifecycleEvent | ParsedAccessEvent;

const ACCESS_EVENTS: Record<string, AccessReason> = {
  member_left_channel: "member_left",
  channel_left: "channel_left",
  group_left: "channel_left",
  channel_converted_to_private: "converted_to_private",
  channel_archive: "archived",
  group_archive: "archived",
  channel_deleted: "deleted",
  group_deleted: "deleted",
};

/** Message subtypes that carry words from a person or an app. The rest (joins, topic changes) are not messages for the project. */
const DELIVERED_SUBTYPES = new Set(["thread_broadcast", "file_share", "me_message", "bot_message"]);

/**
 * What the first letter of an id allows for each kind: `C` a public channel, `D` a direct message, and a private channel or group
 * chat is neither (`C` for a new private channel, `G` for an old one or a group chat).
 */
const ID_PREFIX: Record<ConversationKind, RegExp> = {
  public_channel: /^C/,
  private_channel: /^[^D]/,
  im: /^D/,
  mpim: /^[^D]/,
};

const text = (value: unknown): string | null =>
  typeof value === "string" && value !== "" ? value : null;
const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];

function firstAuthorized(value: unknown): ParsedMessageEvent["firstAuthorized"] {
  const first = Array.isArray(value) ? value[0] : null;
  if (!isObject(first) || first.is_bot === true) return null;
  const teamId = text(first.team_id);
  const userId = text(first.user_id);
  return teamId && userId ? { teamId, userId } : null;
}

const filesAs = (message: SlackMessage) =>
  message.files.map((file) => `${file.id}:${file.isUnavailable}`).join();

const readsTheSame = (before: SlackMessage | null, now: SlackMessage): boolean =>
  before !== null &&
  before.editedTs === now.editedTs &&
  before.text === now.text &&
  filesAs(before) === filesAs(now);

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
  if (inner.type === "channel_id_changed") {
    const oldId = text(inner.old_channel_id);
    const newId = text(inner.new_channel_id);
    if (!oldId || !newId) return null;
    return {
      type: "access",
      reason: "channel_id_changed",
      eventId,
      teamId: text(payload.team_id),
      channelId: oldId,
      userId: null,
      userTeamId: null,
      private: true,
      newChannelId: newId,
    };
  }
  const accessReason = typeof inner.type === "string" ? ACCESS_EVENTS[inner.type] : undefined;
  if (accessReason !== undefined) {
    const channel = text(inner.channel);
    if (!channel) return null;
    const name = String(inner.type);
    return {
      type: "access",
      reason: accessReason,
      eventId,
      teamId: text(payload.team_id),
      channelId: channel,
      // Who left: `user` for somebody leaving a channel, and, for the person's own leave event, the actor when the event names one.
      userTeamId: text(inner.team) ?? text(payload.team_id),
      userId:
        accessReason === "member_left"
          ? text(inner.user)
          : accessReason === "channel_left"
            ? (text(inner.actor_id) ?? text(inner.user))
            : null,
      private: !name.startsWith("channel_"),
      newChannelId: null,
    };
  }
  if (inner.type !== "message") return null;
  const channelId = text(inner.channel);
  if (!channelId) return null;
  const stated = KIND_OF_CHANNEL_TYPE[text(inner.channel_type) ?? ""] ?? null;
  const kind = stated !== null && ID_PREFIX[stated].test(channelId) ? stated : null;
  const subtype = text(inner.subtype);
  // The channel was public until now: Slack says so as a message of the channel itself (whether and to whom it is delivered is not
  // documented, so the kit also notices a conversion at the next message of the channel).
  if (subtype === "channel_convert_to_private") {
    return {
      type: "access",
      reason: "converted_to_private",
      eventId,
      teamId: text(payload.team_id),
      channelId,
      userId: null,
      userTeamId: null,
      private: false,
      newChannelId: null,
    };
  }
  const base = {
    type: "message" as const,
    eventId,
    channelId,
    kind,
    eventContext: text(payload.event_context),
    firstAuthorized: firstAuthorized(payload.authorizations),
    apiAppId: text(payload.api_app_id),
    eventTs: text(inner.event_ts),
    isExternallyShared: payload.is_ext_shared_channel === true,
    unchanged: false,
  };
  if (subtype === "message_deleted") {
    const ts = text(inner.deleted_ts);
    if (!ts) return null;
    return { ...base, change: "deleted", message: null, ts, key: `deleted:${channelId}:${ts}` };
  }
  if (subtype === "message_changed") {
    const message = normalizeMessage(inner.message, channelId);
    if (!message) return null;
    // An edit is identified by the message, the moment of the edit and the event: `edited.ts` alone has whole seconds, so two
    // edits of one second share it. A repeated delivery has all three.
    const moments = [message.editedTs, base.eventTs].filter((one) => one !== null).join(":");
    return {
      ...base,
      change: "edited",
      message,
      ts: message.ts,
      key: `edited:${channelId}:${message.ts}:${moments}`,
      unchanged: readsTheSame(normalizeMessage(inner.previous_message, channelId), message),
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

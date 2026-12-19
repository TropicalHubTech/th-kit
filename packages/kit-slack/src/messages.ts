// What a message is to the project: the same shape from the live event, from the backfill and from a context read.
import { isObject } from "./transport.ts";
import type { ConversationKind } from "./types.ts";

export interface SlackFileRef {
  id: string;
  name: string | null;
  mimeType: string | null;
  size: number | null;
  /** The master copy lives outside Slack (a remote file): it cannot be downloaded with the token. */
  isExternal: boolean;
  /** Slack hides the file (`is_hidden_by_limit`) or it was deleted: there is nothing to download. */
  isUnavailable: boolean;
  urlPrivate: string | null;
  urlPrivateDownload: string | null;
  permalink: string | null;
  /** The conversation the message with this file was read in: a download is judged against it, not against what a caller says. */
  channelId: string | null;
}

export interface SlackMessage {
  ts: string;
  channelId: string;
  /** The ts of the thread parent; the message's own ts for a parent that has replies. Null outside a thread. */
  threadTs: string | null;
  authorId: string | null;
  botId: string | null;
  /** The raw mrkdwn text, with `<@U..>`, `<#C..|name>` and `<url|label>` as Slack sends it. */
  text: string;
  subtype: string | null;
  files: SlackFileRef[];
  /** The ts of the last edit, when edited. */
  editedTs: string | null;
  /** Only when Slack sends them in the object; never relied on. */
  replyCount: number | null;
  latestReply: string | null;
}

const text = (value: unknown): string | null =>
  typeof value === "string" && value !== "" ? value : null;
const num = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) ? value : null;

export function normalizeFile(raw: unknown, channelId: string | null = null): SlackFileRef | null {
  if (!isObject(raw)) return null;
  const id = text(raw.id);
  if (!id) return null;
  return {
    id,
    name: text(raw.name),
    mimeType: text(raw.mimetype),
    size: num(raw.size),
    isExternal: raw.is_external === true || raw.mode === "external",
    isUnavailable:
      raw.is_deleted === true ||
      raw.is_tombstoned === true ||
      (raw.is_hidden_by_limit !== undefined &&
        raw.is_hidden_by_limit !== false &&
        raw.is_hidden_by_limit !== 0) ||
      raw.mode === "tombstone" ||
      raw.mode === "hidden_by_limit",
    urlPrivate: text(raw.url_private),
    urlPrivateDownload: text(raw.url_private_download),
    permalink: text(raw.permalink),
    channelId,
  };
}

/** Null when the object has no `ts`: it is not a message. */
export function normalizeMessage(raw: unknown, channelId: string): SlackMessage | null {
  if (!isObject(raw)) return null;
  const ts = text(raw.ts);
  if (!ts) return null;
  const edited = isObject(raw.edited) ? text(raw.edited.ts) : null;
  const files = Array.isArray(raw.files)
    ? raw.files
        .map((file) => normalizeFile(file, channelId))
        .filter((file): file is SlackFileRef => file !== null)
    : [];
  return {
    ts,
    channelId,
    threadTs: text(raw.thread_ts),
    authorId: text(raw.user),
    botId: text(raw.bot_id),
    text: typeof raw.text === "string" ? raw.text : "",
    subtype: text(raw.subtype),
    files,
    editedTs: edited,
    replyCount: num(raw.reply_count),
    latestReply: text(raw.latest_reply),
  };
}

/** Slack timestamps (`1700000000.000100`) order as numbers; compare without losing the microseconds. */
export function compareTs(left: string, right: string): number {
  const [leftSeconds = "0", leftMicro = ""] = left.split(".");
  const [rightSeconds = "0", rightMicro = ""] = right.split(".");
  const seconds = Number(leftSeconds) - Number(rightSeconds);
  if (seconds !== 0) return seconds < 0 ? -1 : 1;
  const a = leftMicro.padEnd(6, "0");
  const b = rightMicro.padEnd(6, "0");
  return a === b ? 0 : a < b ? -1 : 1;
}

export const KIND_OF_CHANNEL_TYPE: Record<string, ConversationKind> = {
  channel: "public_channel",
  group: "private_channel",
  im: "im",
  mpim: "mpim",
};

/** The kind of a `conversations.info` object. */
export function kindOfConversation(raw: Record<string, unknown>): ConversationKind | null {
  if (raw.is_im === true) return "im";
  if (raw.is_mpim === true) return "mpim";
  if (raw.is_private === true || raw.is_group === true) return "private_channel";
  if (raw.is_channel === true) return "public_channel";
  return null;
}

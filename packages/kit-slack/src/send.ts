// Writing as the person (or as the bot). A write is sent once: Slack documents no idempotency key for it, so a write that may
// have happened is `unknown_outcome`, and `findOwnMessage` settles it by reading. The only retry is after a 429.
import type { Caller } from "./caller.ts";
import { SlackDeclarationError, SlackError, isSlackError } from "./errors.ts";
import { compareTs, normalizeMessage, type SlackMessage } from "./messages.ts";
import { checkId, checkTs } from "./ids.ts";
import { wireText, type Mrkdwn } from "./text.ts";
import { hintFor, isObject } from "./transport.ts";

/** Slack truncates text beyond this, for a post and for an update alike: the kit refuses it instead, so nothing is cut in silence. */
export const TEXT_MAX = 40_000;

export interface SendInput {
  channel: string;
  /** A plain string is escaped; `Mrkdwn` (from `mrkdwn` or `slackText`) is sent as built. */
  text: string | Mrkdwn;
  /** Reply in this thread. */
  threadTs?: string;
  /** With `threadTs`: also show the reply in the channel. */
  broadcast?: boolean;
}

export interface Sent {
  channelId: string;
  ts: string;
}

function checkText(text: string | Mrkdwn, operation: string): string {
  const wire = wireText(text);
  if (wire.trim() === "")
    throw new SlackError({ kind: "validation", operation, hint: "The text is empty." });
  // Characters, not UTF-16 units: an emoji is one.
  if ([...wire].length > TEXT_MAX)
    throw new SlackError({
      kind: "validation",
      operation,
      hint: `The text is over ${TEXT_MAX} characters: Slack would cut it. The kit does not split a message.`,
    });
  return wire;
}

const channelOf = (body: Record<string, unknown>, fallback: string): string =>
  typeof body.channel === "string" ? body.channel : fallback;

export async function sendMessage(caller: Caller, input: SendInput): Promise<Sent> {
  checkId(input.channel, "the channel");
  if (input.threadTs) checkTs(input.threadTs, "threadTs");
  const text = checkText(input.text, "chat.postMessage");
  if (input.broadcast && !input.threadTs)
    throw new SlackDeclarationError(
      "broadcast needs threadTs: it shows a thread reply in the channel",
    );
  const body = await caller.call(
    "chat.postMessage",
    {
      channel: input.channel,
      text,
      mrkdwn: true,
      ...(input.threadTs ? { thread_ts: input.threadTs } : {}),
      ...(input.broadcast ? { reply_broadcast: true } : {}),
    },
    "write",
  );
  const ts = typeof body.ts === "string" ? body.ts : null;
  if (ts === null)
    throw new SlackError({
      kind: "unknown_outcome",
      operation: "chat.postMessage",
      hint: hintFor("unknown_outcome"),
    });
  return { channelId: channelOf(body, input.channel), ts };
}

/** Opens (or finds) the direct message with 1 to 8 people and sends in it, as the person. */
export async function sendDirect(
  caller: Caller,
  input: { userIds: readonly string[]; text: string | Mrkdwn; threadTs?: string },
): Promise<Sent> {
  if (input.userIds.length < 1 || input.userIds.length > 8)
    throw new SlackDeclarationError("a direct message is with 1 to 8 people besides the sender");
  for (const userId of input.userIds) checkId(userId, "a person");
  // Opening a conversation that exists changes nothing, so it may be repeated.
  const opened = await caller.call(
    "conversations.open",
    { users: input.userIds.join(",") },
    "read",
  );
  const channel =
    isObject(opened.channel) && typeof opened.channel.id === "string" ? opened.channel.id : null;
  if (channel === null)
    throw new SlackError({
      kind: "not_found",
      operation: "conversations.open",
      hint: "Slack opened no conversation.",
    });
  return sendMessage(caller, {
    channel,
    text: input.text,
    ...(input.threadTs ? { threadTs: input.threadTs } : {}),
  });
}

export async function editMessage(
  caller: Caller,
  input: { channel: string; ts: string; text: string | Mrkdwn },
): Promise<Sent> {
  checkId(input.channel, "the channel");
  checkTs(input.ts, "ts");
  const text = checkText(input.text, "chat.update");
  // `parse: none` is said out loud: chat.update does not treat text like chat.postMessage unless it is told to.
  const body = await caller.call(
    "chat.update",
    { channel: input.channel, ts: input.ts, text, parse: "none" },
    "write",
  );
  return { channelId: channelOf(body, input.channel), ts: input.ts };
}

export async function deleteMessage(
  caller: Caller,
  input: { channel: string; ts: string },
): Promise<void> {
  checkId(input.channel, "the channel");
  checkTs(input.ts, "ts");
  await caller.call("chat.delete", { channel: input.channel, ts: input.ts }, "write");
}

/** `alreadyDone` is true when the reaction was already there (adding) or not there (removing): the goal is reached. */
export async function reactToMessage(
  caller: Caller,
  input: { channel: string; ts: string; name: string; remove?: boolean },
): Promise<{ alreadyDone: boolean }> {
  checkId(input.channel, "the channel");
  checkTs(input.ts, "ts");
  if (!/^[a-z0-9_+\-:]{1,100}$/i.test(input.name))
    throw new SlackDeclarationError("a reaction is an emoji name without colons, such as thumbsup");
  try {
    await caller.call(
      input.remove ? "reactions.remove" : "reactions.add",
      { channel: input.channel, timestamp: input.ts, name: input.name },
      "write",
    );
    return { alreadyDone: false };
  } catch (error) {
    if (isSlackError(error) && (error.code === "already_reacted" || error.code === "no_reaction"))
      return { alreadyDone: true };
    throw error;
  }
}

export async function permalinkOf(caller: Caller, channel: string, ts: string): Promise<string> {
  checkId(channel, "the channel");
  checkTs(ts, "ts");
  const body = await caller.call("chat.getPermalink", { channel, message_ts: ts }, "read");
  if (typeof body.permalink !== "string")
    throw new SlackError({
      kind: "not_found",
      operation: "chat.getPermalink",
      hint: "Slack returned no link.",
    });
  return body.permalink;
}

const squash = (text: string) => text.replace(/\s+/g, " ").trim();

/** The margin kept before `since`: the clock the caller took `since` from need not agree with Slack's. */
export const FIND_MARGIN_SECONDS = 300;

export type FindResult =
  /** Messages of this person with this text, newest first. A send may have happened more than once: look at all of them. */
  | { status: "found"; messages: SlackMessage[] }
  /**
   * Nothing was seen, or the search could not be complete. This is NEVER "it was not sent": Slack may have changed the text,
   * the message may be older than the window, or the history may be cut. Deciding to send again is the person's.
   */
  | { status: "unknown"; reason: "not_seen" | "cut" | "unavailable" };

/**
 * Settles an `unknown_outcome`: looks in the conversation (or the thread), page by page up to the end, for messages of this
 * connection sent from `since` (a Slack ts, or epoch seconds from before the send; a margin for clock differences is added)
 * with the same text. A heuristic by design, since Slack gives no idempotency key: the answer is "found" or "I do not know".
 */
export async function findOwnMessage(
  caller: Caller,
  input: {
    channel: string;
    text: string | Mrkdwn;
    since: string;
    threadTs?: string;
    maxPages?: number;
  },
): Promise<FindResult> {
  checkId(input.channel, "the channel");
  checkTs(input.since.includes(".") ? input.since : `${input.since}.0`, "since");
  if (input.threadTs) checkTs(input.threadTs, "threadTs");
  const wanted = squash(wireText(input.text));
  const method = input.threadTs ? "conversations.replies" : "conversations.history";
  const oldest = String(Math.max(0, Number(input.since) - FIND_MARGIN_SECONDS));
  const found: SlackMessage[] = [];
  let limited = false;
  let cursor: string | null = null;
  for (let page = 0; page < (input.maxPages ?? 10); page++) {
    let body;
    try {
      body = await caller.call(
        method,
        {
          channel: input.channel,
          oldest,
          inclusive: true,
          limit: 200,
          ...(input.threadTs ? { ts: input.threadTs } : {}),
          ...(cursor ? { cursor } : {}),
        },
        "read",
      );
    } catch (error) {
      if (!isSlackError(error)) throw error;
      return { status: "unknown", reason: error.kind === "unavailable" ? "unavailable" : "cut" };
    }
    if (!Array.isArray(body.messages)) return { status: "unknown", reason: "unavailable" };
    if (body.is_limited === true) limited = true;
    for (const raw of body.messages) {
      const message = normalizeMessage(raw, input.channel);
      if (
        message &&
        message.authorId === caller.connection.slackUserId &&
        squash(message.text) === wanted &&
        compareTs(message.ts, oldest) >= 0
      )
        found.push(message);
    }
    const meta = isObject(body.response_metadata) ? body.response_metadata : {};
    const next = typeof meta.next_cursor === "string" ? meta.next_cursor : "";
    if (next === "")
      return found.length > 0
        ? { status: "found", messages: sortNewest(found) }
        : { status: "unknown", reason: limited ? "cut" : "not_seen" };
    cursor = next;
  }
  return found.length > 0
    ? { status: "found", messages: sortNewest(found) }
    : { status: "unknown", reason: "cut" };
}

const sortNewest = (messages: SlackMessage[]) =>
  [...messages].sort((left, right) => compareTs(right.ts, left.ts));

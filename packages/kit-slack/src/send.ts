// Writing as the person (or as the bot). A write is sent once: Slack documents no idempotency key for it, so a write that may
// have happened is `unknown_outcome`, and `findOwnMessage` settles it by reading. The only retry is after a 429.
import type { Caller } from "./caller.ts";
import { SlackDeclarationError, SlackError, isSlackError } from "./errors.ts";
import { compareTs, normalizeMessage, type SlackMessage } from "./messages.ts";
import { wireText, type Mrkdwn } from "./text.ts";
import { hintFor, isObject } from "./transport.ts";

/** Slack truncates text beyond this: the kit refuses it instead, so nothing is cut in silence. */
export const TEXT_MAX = 40_000;

export interface SendInput {
  channel: string;
  /** A plain string is escaped; `Mrkdwn` (from `mrkdwn` or `slackText`) is sent as built. */
  text: string | Mrkdwn;
  /** Reply in this thread. */
  threadTs?: string;
  /** With `threadTs`: also show the reply in the channel. */
  broadcast?: boolean;
  /** `bot` sends as the bot of the app (needs the bot scope at connection time). Default: as the person. */
  as?: "user" | "bot";
}

export interface Sent {
  channelId: string;
  ts: string;
}

function checkText(text: string | Mrkdwn, operation: string): string {
  const wire = wireText(text);
  if (wire.trim() === "")
    throw new SlackError({ kind: "validation", operation, hint: "The text is empty." });
  if (wire.length > TEXT_MAX)
    throw new SlackError({
      kind: "validation",
      operation,
      hint: `The text is over ${TEXT_MAX} characters: Slack would cut it.`,
    });
  return wire;
}

const channelOf = (body: Record<string, unknown>, fallback: string): string =>
  typeof body.channel === "string" ? body.channel : fallback;

export async function sendMessage(caller: Caller, input: SendInput): Promise<Sent> {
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
    { as: input.as ?? "user" },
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
  input: { channel: string; ts: string; text: string | Mrkdwn; as?: "user" | "bot" },
): Promise<Sent> {
  const text = checkText(input.text, "chat.update");
  const body = await caller.call(
    "chat.update",
    { channel: input.channel, ts: input.ts, text },
    "write",
    { as: input.as ?? "user" },
  );
  return { channelId: channelOf(body, input.channel), ts: input.ts };
}

export async function deleteMessage(
  caller: Caller,
  input: { channel: string; ts: string; as?: "user" | "bot" },
): Promise<void> {
  await caller.call("chat.delete", { channel: input.channel, ts: input.ts }, "write", {
    as: input.as ?? "user",
  });
}

/** `alreadyDone` is true when the reaction was already there (adding) or not there (removing): the goal is reached. */
export async function reactToMessage(
  caller: Caller,
  input: { channel: string; ts: string; name: string; remove?: boolean },
): Promise<{ alreadyDone: boolean }> {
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

/**
 * Settles an `unknown_outcome`: looks in the conversation (or the thread) for a message of this connection sent at or after
 * `since` (a Slack ts, or the epoch seconds before the send) with the same text. A heuristic by design, since Slack gives no
 * idempotency key: null means "not found", and the caller decides whether sending again is acceptable.
 */
export async function findOwnMessage(
  caller: Caller,
  input: {
    channel: string;
    text: string | Mrkdwn;
    since: string;
    threadTs?: string;
    as?: "user" | "bot";
  },
): Promise<SlackMessage | null> {
  const wanted = squash(wireText(input.text));
  const method = input.threadTs ? "conversations.replies" : "conversations.history";
  const body = await caller.call(
    method,
    {
      channel: input.channel,
      oldest: input.since,
      inclusive: true,
      limit: 100,
      ...(input.threadTs ? { ts: input.threadTs } : {}),
    },
    "read",
  );
  const isMine = (message: SlackMessage): boolean =>
    input.as === "bot"
      ? message.botId !== null ||
        (caller.connection.botUserId !== null && message.authorId === caller.connection.botUserId)
      : message.authorId === caller.connection.slackUserId;
  if (!Array.isArray(body.messages)) return null;
  const found = body.messages
    .map((raw) => normalizeMessage(raw, input.channel))
    .filter((message): message is SlackMessage => message !== null)
    .filter((message) => isMine(message) && squash(message.text) === wanted)
    .filter((message) => compareTs(message.ts, input.since) >= 0)
    .sort((left, right) => compareTs(right.ts, left.ts));
  return found[0] ?? null;
}

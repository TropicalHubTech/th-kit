// Writing as the person (or as the bot). A write is sent once: Slack documents no idempotency key for it, so a write that may
// have happened is `unknown_outcome`, and `findOwnMessage` settles it by reading. The only retry is after a 429.
import type { Caller } from "./caller.ts";
import { SlackDeclarationError, SlackError, isSlackError } from "./errors.ts";
import { compareTs, normalizeMessage, type SlackMessage } from "./messages.ts";
import { checkId, checkTs } from "./ids.ts";
import { wireText, type Mrkdwn } from "./text.ts";
import { hintFor, isObject } from "./transport.ts";

/**
 * What Slack takes in one message: `chat.update` refuses more than this (`msg_too_long`), and `chat.postMessage` splits it into
 * several messages (and cuts what passes 40,000 characters). The kit refuses more than this for a post and an edit alike, before
 * calling Slack, so nothing is split or cut in a way the project did not choose: `splitText` divides a text when the project wants.
 */
export const TEXT_MAX = 4_000;

/**
 * Divides a text into pieces of at most `max` characters (counted as characters, an emoji is one) that put together give the text
 * back exactly. A piece ends at a paragraph break, else a line break, else a space, when there is one in reach; it never ends in the
 * middle of a `<...>` token (a link, a mention) nor inside a character. Text that already fits is one piece.
 */
export function splitText(text: string, options: { max?: number } = {}): string[] {
  const max = options.max ?? TEXT_MAX;
  if (!Number.isInteger(max) || max < 1)
    throw new SlackDeclarationError("splitText: max must be a whole number of at least 1");
  const chars = [...text];
  const pieces: string[] = [];
  let start = 0;
  while (chars.length - start > max) {
    const limit = start + max;
    let cut = limit;
    for (const separator of ["\n\n", "\n", " "]) {
      let found = -1;
      for (let end = limit; end > start; end--)
        if (chars.slice(end - separator.length, end).join("") === separator) {
          found = end;
          break;
        }
      if (found > start) {
        cut = found;
        break;
      }
    }
    // A cut inside `<...>` moves back to where the token began, when it began inside this piece.
    const piece = chars.slice(start, cut);
    const open = piece.lastIndexOf("<");
    if (open > 0 && piece.lastIndexOf(">") < open) cut = start + open;
    pieces.push(chars.slice(start, cut).join(""));
    start = cut;
  }
  pieces.push(chars.slice(start).join(""));
  return pieces;
}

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
  /** The top-level message. */
  ts: string;
  /**
   * Every message that was posted, in the order they were sent, ending with `ts`: more than one only when Slack split the text
   * itself (which a text within `TEXT_MAX` does not get). Edit or delete all of them.
   */
  timestamps: string[];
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
      hint: `The text is over ${TEXT_MAX} characters: send it in pieces (splitText divides it).`,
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
  // Slack names every message of a split post in `split_message_timestamps`, the top-level one last.
  const split = Array.isArray(body.split_message_timestamps)
    ? body.split_message_timestamps.filter((item): item is string => typeof item === "string")
    : [];
  return {
    channelId: channelOf(body, input.channel),
    ts,
    timestamps: split.length > 0 ? (split.includes(ts) ? split : [...split, ts]) : [ts],
  };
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
  return { channelId: channelOf(body, input.channel), ts: input.ts, timestamps: [input.ts] };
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

export type FindResult =
  /** Messages of this person with this text, newest first. A send may have happened more than once: look at all of them. */
  | { status: "found"; messages: SlackMessage[] }
  /**
   * Nothing was seen, or the search could not be complete. This is NEVER "it was not sent": Slack may have changed the text,
   * the message may be older than the window, or the history may be cut. Deciding to send again is the person's.
   */
  | { status: "unknown"; reason: "not_seen" | "cut" | "unavailable" };

/** The newest message of a conversation (or of a thread) as Slack dated it, or `0.000000` when there is none. */
export async function latestTs(
  caller: Caller,
  input: { channel: string; threadTs?: string; maxPages?: number },
): Promise<string> {
  checkId(input.channel, "the channel");
  if (input.threadTs) checkTs(input.threadTs, "threadTs");
  let newest = "0.000000";
  let cursor: string | null = null;
  // A conversation answers newest first, so one message is enough; a thread answers oldest first, so it is read to its end.
  for (let page = 0; page < (input.maxPages ?? 20); page++) {
    const body = await caller.call(
      input.threadTs ? "conversations.replies" : "conversations.history",
      {
        channel: input.channel,
        limit: input.threadTs ? 200 : 1,
        ...(input.threadTs ? { ts: input.threadTs } : {}),
        ...(cursor ? { cursor } : {}),
      },
      "read",
    );
    if (!Array.isArray(body.messages))
      throw new SlackError({
        kind: "unavailable",
        operation: "latestTs",
        hint: "Slack did not list the messages.",
      });
    for (const raw of body.messages) {
      const message = normalizeMessage(raw, input.channel);
      if (message && compareTs(message.ts, newest) > 0) newest = message.ts;
    }
    if (!input.threadTs) return newest;
    const meta = isObject(body.response_metadata) ? body.response_metadata : {};
    const next = typeof meta.next_cursor === "string" ? meta.next_cursor : "";
    if (next === "") return newest;
    cursor = next;
  }
  throw new SlackError({
    kind: "unavailable",
    operation: "latestTs",
    hint: "The thread is too long to find its newest message.",
  });
}

/**
 * Settles an `unknown_outcome`: looks in the conversation (or the thread), page by page up to the end, for messages of this
 * connection with the same text that Slack dated AFTER `afterTs`, a ts the project read with `latestTs` BEFORE it sent. An earlier
 * identical message is therefore never taken for this send. A heuristic by design, since Slack gives no idempotency key: the
 * answer is "found" or "I do not know". Two identical sends of the same person at the same time cannot be told apart: all are listed.
 */
export async function findOwnMessage(
  caller: Caller,
  input: {
    channel: string;
    text: string | Mrkdwn;
    /** The Slack ts read before sending (`latestTs`). Nothing at or before it is taken for the send. */
    afterTs: string;
    threadTs?: string;
    maxPages?: number;
  },
): Promise<FindResult> {
  checkId(input.channel, "the channel");
  checkTs(input.afterTs, "afterTs");
  if (input.threadTs) checkTs(input.threadTs, "threadTs");
  const wanted = squash(wireText(input.text));
  const method = input.threadTs ? "conversations.replies" : "conversations.history";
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
          oldest: input.afterTs,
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
        compareTs(message.ts, input.afterTs) > 0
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

/** How long before a send the window to look for it opens (clocks differ), and how long a send stays settleable. */
const SETTLE_SKEW_MS = 60_000;
const SETTLE_WINDOW_MS = 10 * 60_000;
const SETTLE_MAX = 200;

/**
 * The sends of this process whose outcome is unknown, kept in memory (bounded, expiring) so that `findOwnMessage` can settle one
 * in a conversation the person's listening does not cover: only for that conversation, that thread and that text, and only from
 * a little before the send. Nothing else is read there. Settled or expired, the permission is gone.
 */
export function createSettleBook(now: () => number) {
  const open = new Map<string, { from: string; until: number }>();
  const keyOf = (
    connectionId: string,
    input: { channel: string; threadTs?: string; text: string | Mrkdwn },
  ) =>
    JSON.stringify([
      connectionId,
      input.channel,
      input.threadTs ?? "",
      squash(wireText(input.text)),
    ]);
  const prune = () => {
    for (const [key, entry] of open) if (entry.until <= now()) open.delete(key);
    for (const key of open.keys()) if (open.size > SETTLE_MAX) open.delete(key);
  };
  return {
    remember(
      connectionId: string,
      input: { channel: string; threadTs?: string; text: string | Mrkdwn },
      startedAt: number,
    ) {
      prune();
      open.set(keyOf(connectionId, input), {
        from: `${Math.floor((startedAt - SETTLE_SKEW_MS) / 1000)}.000000`,
        until: now() + SETTLE_WINDOW_MS,
      });
    },
    /** The ts to look from for an unsettled send of exactly this, or null. */
    from(
      connectionId: string,
      input: { channel: string; threadTs?: string; text: string | Mrkdwn },
    ) {
      prune();
      return open.get(keyOf(connectionId, input))?.from ?? null;
    },
    settle(
      connectionId: string,
      input: { channel: string; threadTs?: string; text: string | Mrkdwn },
    ) {
      open.delete(keyOf(connectionId, input));
    },
  };
}

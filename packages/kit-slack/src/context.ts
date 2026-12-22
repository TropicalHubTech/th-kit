// Reading around a message: the messages next to it, the whole thread, and the words of a message with its mentions resolved.
// Always with the requester's own token: what a person cannot see, the context does not show them.
import type { Caller } from "./caller.ts";
import { getConversation, getPerson } from "./conversations.ts";
import { compareTs, type SlackMessage } from "./messages.ts";
import { pages, type Cut } from "./reading.ts";
import { resolveSlackText, type ResolvedText } from "./text.ts";

export interface ContextResult {
  /** Oldest first. */
  messages: SlackMessage[];
  complete: boolean;
  cuts: Cut[];
  visibleTo: string[];
}

const ascending = (messages: SlackMessage[]) =>
  [...messages].sort((left, right) => compareTs(left.ts, right.ts));

/** Every message of a thread, parent first, to the end of the pages. */
export async function readThread(
  caller: Caller,
  channelId: string,
  threadTs: string,
  options: { pageSize?: number; maxPages?: number } = {},
): Promise<ContextResult> {
  const result = await pages(
    caller,
    "conversations.replies",
    { channel: channelId, ts: threadTs, limit: options.pageSize ?? 200 },
    options.maxPages ?? 20,
    channelId,
  );
  const cuts: Cut[] = result.cut ? [result.cut] : [];
  if (result.limited) cuts.push({ reason: "plan_limit" });
  return {
    messages: ascending(result.messages),
    complete: cuts.length === 0,
    cuts,
    visibleTo: [caller.connection.id],
  };
}

/**
 * The message and the ones next to it in the channel. `after` needs the newer messages read back to the anchor, so a cut leaves
 * `after` out (it would be the newest ones, not the adjacent ones) and says so.
 */
export async function readAround(
  caller: Caller,
  channelId: string,
  ts: string,
  options: { before?: number; after?: number; maxPages?: number } = {},
): Promise<ContextResult> {
  const before = Math.max(0, Math.min(options.before ?? 5, 100));
  const after = Math.max(0, Math.min(options.after ?? 5, 100));
  const cuts: Cut[] = [];
  const found = new Map<string, SlackMessage>();
  const back = await pages(
    caller,
    "conversations.history",
    { channel: channelId, latest: ts, inclusive: true, limit: before + 1 },
    1,
    channelId,
  );
  // One page of `before + 1` is the whole ask: its cursor is not followed, so it is not a cut.
  for (const message of back.messages.slice(0, before + 1)) found.set(message.ts, message);
  if (back.cut && back.cut.reason !== "page_cap") cuts.push(back.cut);
  if (back.limited) cuts.push({ reason: "plan_limit" });
  if (after > 0 && cuts.length === 0) {
    const forward = await pages(
      caller,
      "conversations.history",
      { channel: channelId, oldest: ts, inclusive: false, limit: 200 },
      options.maxPages ?? 10,
      channelId,
    );
    if (forward.cut) cuts.push(forward.cut);
    else
      for (const message of ascending(forward.messages).slice(0, after))
        found.set(message.ts, message);
  }
  return {
    messages: ascending([...found.values()]),
    complete: cuts.length === 0,
    cuts,
    visibleTo: [caller.connection.id],
  };
}

/** At most this many distinct people and channels are looked up for one text. */
export const MENTION_LOOKUPS_MAX = 25;

/**
 * Plain words for a message text: people and channels it mentions are named through Slack with the requester's token (a name
 * that cannot be read stays as its id). Kept per call: nothing is cached across people.
 */
export async function resolveMessageText(
  caller: Caller,
  text: string,
  options: { channelAllowed?: (channelId: string) => Promise<boolean> } = {},
): Promise<ResolvedText> {
  const first = resolveSlackText(text);
  const users = new Map<string, string>();
  const channels = new Map<string, string>();
  let lookups = 0;
  for (const id of first.userIds) {
    if (lookups++ >= MENTION_LOOKUPS_MAX) break;
    try {
      const person = await getPerson(caller, id);
      users.set(id, person.displayName ?? person.realName ?? person.name ?? id);
    } catch {
      /* stays an id */
    }
  }
  for (const id of first.channelIds) {
    if (lookups++ >= MENTION_LOOKUPS_MAX) break;
    try {
      // A conversation the owner does not listen to is not named either: its name is a read of it.
      if (options.channelAllowed && !(await options.channelAllowed(id))) continue;
      const conversation = await getConversation(caller, id);
      if (conversation.name) channels.set(id, conversation.name);
    } catch {
      /* stays an id */
    }
  }
  return resolveSlackText(text, { user: (id) => users.get(id), channel: (id) => channels.get(id) });
}

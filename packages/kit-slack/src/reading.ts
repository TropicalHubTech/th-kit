// Catching up on what the live events did not bring: a conversation read from a marker, with the replies of threads that were
// already known, and a result that SAYS whether it came whole or cut, and why. Nothing is cut in silence.
import type { Caller } from "./caller.ts";
import { isSlackError } from "./errors.ts";
import { compareTs, normalizeMessage, type SlackMessage } from "./messages.ts";
import { isObject } from "./transport.ts";

/** Where a conversation was read to. Persist it as JSON; it holds timestamps only, never a cursor (they expire). */
export interface ReadMarker {
  /** Everything up to this ts (exclusive of nothing newer) was read and handed over. Null before the first complete read. */
  readUntil: string | null;
  /**
   * Set while a read was cut: the newest ts of the range being read and the oldest ts reached, so the next read goes on from
   * there instead of starting over. `readUntil` does not move until the range is whole.
   */
  backlog: { newest: string; before: string } | null;
  /** Thread parent ts to the ts of the last reply read. Only threads in this list are checked for new replies. */
  threads: Record<string, string>;
}

export const emptyMarker = (): ReadMarker => ({ readUntil: null, backlog: null, threads: {} });

/** Makes the next read check this thread, which the kit has not seen yet (a parent older than the first read). */
export function trackThread(marker: ReadMarker, parentTs: string): ReadMarker {
  return marker.threads[parentTs] === undefined
    ? { ...marker, threads: { ...marker.threads, [parentTs]: "0" } }
    : marker;
}

export type CutReason =
  /** Slack says messages before the result exist but are beyond the message limit of the plan (`is_limited`). */
  | "plan_limit"
  /** Slack refused this person the conversation or the scope (not a member, restricted, missing scope). */
  | "permission"
  /** Slack asked to wait longer than the caller allows. `retryAfterMs` says how long. */
  | "rate_limited"
  /** The page cap of this read was reached: read again to go on. */
  | "page_cap"
  /** More threads are tracked than the cap checks in one read: the rest were not checked. */
  | "thread_cap"
  /** Slack did not answer. */
  | "unavailable";

export interface Cut {
  reason: CutReason;
  /** A fixed code or a count, never a text from Slack. */
  detail?: string;
  retryAfterMs?: number;
}

export interface ReadOptions {
  marker?: ReadMarker | null;
  /** Where to start when there is no marker yet (a Slack ts). Default: the beginning of the conversation. */
  since?: string;
  /** Messages asked per page. Slack may return fewer; the end is only ever `next_cursor` empty. Default 200. */
  pageSize?: number;
  /** Pages of the main read. Default 20. */
  maxPages?: number;
  /** Threads checked for new replies in one read. Default 50. */
  maxThreads?: number;
  /** Pages per thread. Default 5. */
  maxThreadPages?: number;
  /** A thread whose last known activity is older than this is no longer checked. Default 14 days. */
  threadActiveMs?: number;
  now?: () => number;
}

export interface ReadResult {
  /** Oldest first, thread replies included, each once. */
  messages: SlackMessage[];
  /** Persist this, and give it to the next read. */
  marker: ReadMarker;
  /** True only when nothing was cut. */
  complete: boolean;
  cuts: Cut[];
  /** How many tracked threads were asked for replies in this read, and how many are tracked. Threads never seen are not checked. */
  threads: { checked: number; tracked: number };
  /** Everything here was read with this one connection: it is the only one that may see it. */
  visibleTo: string[];
}

export interface Paged {
  messages: SlackMessage[];
  cut: Cut | null;
  /** Slack said there are messages before this window that the plan hides. */
  limited: boolean;
}

function cutOf(error: unknown): Cut | null {
  if (!isSlackError(error)) return null;
  if (error.kind === "rate_limited")
    return {
      reason: "rate_limited",
      ...(error.retryAfterMs ? { retryAfterMs: error.retryAfterMs } : {}),
    };
  if (error.kind === "not_found" || error.kind === "forbidden" || error.kind === "missing_scope")
    return { reason: "permission", detail: error.code ?? error.kind };
  if (error.kind === "unavailable") return { reason: "unavailable" };
  return null;
}

export async function pages(
  caller: Caller,
  method: "conversations.history" | "conversations.replies",
  base: Record<string, unknown>,
  maxPages: number,
  channelId: string,
): Promise<Paged> {
  const messages: SlackMessage[] = [];
  let cursor: string | null = null;
  let limited = false;
  for (let page = 0; page < maxPages; page++) {
    let body;
    try {
      body = await caller.call(method, { ...base, ...(cursor ? { cursor } : {}) }, "read");
    } catch (error) {
      const cut = cutOf(error);
      if (cut === null) throw error;
      return { messages, cut, limited };
    }
    if (Array.isArray(body.messages))
      for (const raw of body.messages) {
        const message = normalizeMessage(raw, channelId);
        if (message) messages.push(message);
      }
    if (body.is_limited === true) limited = true;
    const meta = isObject(body.response_metadata) ? body.response_metadata : {};
    const next = typeof meta.next_cursor === "string" ? meta.next_cursor : "";
    if (next === "") return { messages, cut: null, limited };
    cursor = next;
  }
  return { messages, cut: { reason: "page_cap", detail: String(maxPages) }, limited };
}

const newest = (messages: readonly SlackMessage[]): string | null =>
  messages.reduce<string | null>(
    (top, message) => (top === null || compareTs(message.ts, top) > 0 ? message.ts : top),
    null,
  );

/** Reads what a conversation holds since the marker, as the connection's own person (Slack decides what that person may see). */
export async function readConversation(
  caller: Caller,
  channelId: string,
  options: ReadOptions = {},
): Promise<ReadResult> {
  const marker = options.marker ?? emptyMarker();
  const pageSize = options.pageSize ?? 200;
  const maxThreads = options.maxThreads ?? 50;
  const maxThreadPages = options.maxThreadPages ?? 5;
  const threadActiveMs = options.threadActiveMs ?? 14 * 24 * 60 * 60_000;
  const now = (options.now ?? Date.now)();
  const cuts: Cut[] = [];

  const oldest = marker.readUntil ?? options.since;
  const history = await pages(
    caller,
    "conversations.history",
    {
      channel: channelId,
      limit: pageSize,
      inclusive: false,
      ...(oldest ? { oldest } : {}),
      ...(marker.backlog ? { latest: marker.backlog.before } : {}),
    },
    options.maxPages ?? 20,
    channelId,
  );
  if (history.cut) cuts.push(history.cut);
  if (history.limited) cuts.push({ reason: "plan_limit" });

  const byTs = new Map<string, SlackMessage>();
  for (const message of history.messages) byTs.set(message.ts, message);

  // Threads: a parent in the window is tracked from now on, and so is the parent of a reply that was also sent to the channel.
  // The last-reply marker never moves here: a reply seen in the channel says nothing about the ones before it.
  const threads = { ...marker.threads };
  for (const message of history.messages) {
    if (message.threadTs === null) continue;
    threads[message.threadTs] ??= "0";
  }

  const blocked = cuts.some(
    (cut) =>
      cut.reason === "rate_limited" || cut.reason === "unavailable" || cut.reason === "permission",
  );
  let checked = 0;
  if (!blocked) {
    const activity = (parentTs: string): number => {
      const lastReply = threads[parentTs] ?? "0";
      return Number(lastReply === "0" ? parentTs : lastReply) * 1000;
    };
    const tracked = Object.keys(threads).filter(
      (parentTs) => now - activity(parentTs) <= threadActiveMs,
    );
    for (const parentTs of Object.keys(threads))
      if (!tracked.includes(parentTs)) delete threads[parentTs];
    tracked.sort((left, right) => activity(right) - activity(left));
    const toCheck = tracked.slice(0, maxThreads);
    if (tracked.length > toCheck.length)
      cuts.push({ reason: "thread_cap", detail: String(tracked.length - toCheck.length) });
    for (const parentTs of toCheck) {
      const known = threads[parentTs] ?? "0";
      const replies = await pages(
        caller,
        "conversations.replies",
        {
          channel: channelId,
          ts: parentTs,
          limit: pageSize,
          inclusive: false,
          ...(known !== "0" ? { oldest: known } : {}),
        },
        maxThreadPages,
        channelId,
      );
      checked += 1;
      const fresh = replies.messages.filter(
        (message) => message.ts !== parentTs && (known === "0" || compareTs(message.ts, known) > 0),
      );
      for (const message of fresh) byTs.set(message.ts, message);
      const top = newest(fresh);
      if (top !== null) threads[parentTs] = top;
      if (replies.cut) {
        // Not found: the thread is gone. Anything else is reported and the thread is checked again next time.
        if (replies.cut.reason === "permission" && replies.cut.detail === "thread_not_found")
          delete threads[parentTs];
        else cuts.push(replies.cut);
        if (replies.cut.reason === "rate_limited") break;
      }
    }
  }

  // The marker moves only when the range of the history is whole (a plan limit counts: what it hides can never be read).
  const top = newest(history.messages);
  let next: ReadMarker;
  if (history.cut === null) {
    const candidates = [marker.readUntil, marker.backlog?.newest ?? null, top].filter(
      (ts): ts is string => ts !== null,
    );
    const readUntil = candidates.reduce<string | null>(
      (high, ts) => (high === null || compareTs(ts, high) > 0 ? ts : high),
      null,
    );
    next = { readUntil, backlog: null, threads };
  } else {
    const reached = history.messages.reduce<string | null>(
      (low, message) => (low === null || compareTs(message.ts, low) < 0 ? message.ts : low),
      null,
    );
    const newestOfRange = marker.backlog?.newest ?? top;
    next = {
      readUntil: marker.readUntil,
      backlog:
        reached !== null && newestOfRange !== null
          ? { newest: newestOfRange, before: reached }
          : marker.backlog,
      threads,
    };
  }

  const messages = [...byTs.values()].sort((left, right) => compareTs(left.ts, right.ts));
  return {
    messages,
    marker: next,
    complete: cuts.length === 0,
    cuts,
    threads: { checked, tracked: Object.keys(threads).length },
    visibleTo: [caller.connection.id],
  };
}

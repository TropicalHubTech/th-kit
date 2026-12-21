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
  /**
   * Tracked threads not yet checked in the current round, so a read that checks only some of them goes on from the others the next
   * time instead of always taking the same ones. Empty: the round is over and the next read starts a new one. May be absent in a
   * marker saved by an older version.
   */
  threadQueue?: string[];
}

export const emptyMarker = (): ReadMarker => ({
  readUntil: null,
  backlog: null,
  threads: {},
  threadQueue: [],
});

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
  /** More threads are tracked than the cap checks in one read: the rest were not checked and come first in the next read. */
  | "thread_cap"
  /** The ceiling of calls to Slack for this read was reached: the threads not checked come first in the next read. */
  | "call_cap"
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
  /** Threads checked for new replies in one read. Default 100. */
  maxThreads?: number;
  /** Pages per thread. Default 5. */
  maxThreadPages?: number;
  /** Calls to Slack in one read, history and threads together: past it the read stops and says what was not checked. Default 150. */
  maxCalls?: number;
  /**
   * Replies are looked for in every top-level message whose last activity is within this window of the newest message read (by
   * Slack's timestamps, never the local clock); a thread older than that is dropped from the marker. Default 14 days.
   */
  threadWindowMs?: number;
}

export interface ReadResult {
  /** Oldest first, thread replies included, each once. */
  messages: SlackMessage[];
  /** Persist this, and give it to the next read. */
  marker: ReadMarker;
  /** True only when nothing was cut. */
  complete: boolean;
  cuts: Cut[];
  /**
   * How many tracked threads were asked for replies in this read, and how many are tracked. `windowMs` is how far back from the
   * newest message a parent is followed: a reply to a message older than that is NOT found by this read.
   */
  threads: { checked: number; tracked: number; windowMs: number };
  /**
   * Edits and deletions of messages already read are not covered by this read (Slack's history shows no changes after the fact):
   * a project that must see them keeps listening to the events. Always "not_covered".
   */
  editsAndDeletions: "not_covered";
  /** Everything here was read with this one connection: it is the only one that may see it. */
  visibleTo: string[];
}

export interface Paged {
  messages: SlackMessage[];
  cut: Cut | null;
  /** Slack said there are messages before this window that the plan hides. */
  limited: boolean;
}

export function cutOf(error: unknown): Cut | null {
  if (!isSlackError(error)) return null;
  if (error.kind === "rate_limited")
    return {
      reason: "rate_limited",
      ...(error.retryAfterMs ? { retryAfterMs: error.retryAfterMs } : {}),
    };
  if (error.kind === "not_found" || error.kind === "forbidden" || error.kind === "missing_scope")
    return { reason: "permission", detail: error.code ?? error.kind };
  // Any other failure of Slack (an answer the kit cannot use, a token that died mid-read) still keeps what was read until then.
  return { reason: "unavailable", detail: error.kind };
}

export async function pages(
  caller: Caller,
  method: "conversations.history" | "conversations.replies",
  base: Record<string, unknown>,
  maxPages: number,
  channelId: string,
  budget: { left: number } = { left: Number.POSITIVE_INFINITY },
): Promise<Paged> {
  const messages: SlackMessage[] = [];
  let cursor: string | null = null;
  let limited = false;
  for (let page = 0; page < maxPages; page++) {
    if (budget.left <= 0) return { messages, cut: { reason: "call_cap" }, limited };
    budget.left -= 1;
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
  const maxThreads = options.maxThreads ?? 100;
  const maxThreadPages = options.maxThreadPages ?? 5;
  const threadWindowMs = options.threadWindowMs ?? 14 * 24 * 60 * 60_000;
  const budget = { left: options.maxCalls ?? 150 };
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
    budget,
  );
  if (history.cut) cuts.push(history.cut);
  if (history.limited) cuts.push({ reason: "plan_limit" });

  const byTs = new Map<string, SlackMessage>();
  for (const message of history.messages) byTs.set(message.ts, message);
  const top = newest(history.messages);

  // Threads: every top-level message read is tracked, whether or not it has replies yet (the first reply may come after this read),
  // and so is the parent of a reply that was also sent to the channel. The last-reply marker never moves here: a reply seen in the
  // channel says nothing about the ones before it.
  const threads = { ...marker.threads };
  const newParents: string[] = [];
  for (const message of history.messages) {
    const parentTs =
      message.threadTs === null || message.threadTs === message.ts ? message.ts : message.threadTs;
    if (threads[parentTs] === undefined) newParents.push(parentTs);
    threads[parentTs] ??= "0";
  }
  // Without a check of threads in this read (a block, or none tracked) what waited keeps waiting.
  let queue: string[] = [...(marker.threadQueue ?? [])];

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
    // The reference is Slack's own newest timestamp, so a clock that is wrong here never drops a thread.
    const reference = Math.max(
      top === null ? 0 : Number(top) * 1000,
      marker.readUntil === null ? 0 : Number(marker.readUntil) * 1000,
      ...Object.keys(threads).map(activity),
    );
    const tracked = Object.keys(threads).filter(
      (parentTs) => reference - activity(parentTs) <= threadWindowMs,
    );
    for (const parentTs of Object.keys(threads))
      if (!tracked.includes(parentTs)) delete threads[parentTs];
    // Round-robin: the threads left unchecked by earlier reads come first, then the ones seen for the first time in this read; when
    // the round is over a new one starts with every tracked thread, the most recently active first.
    const trackedSet = new Set(tracked);
    const waiting = (marker.threadQueue ?? []).filter((parentTs) => trackedSet.has(parentTs));
    const order =
      waiting.length === 0
        ? [...tracked].sort((left, right) => activity(right) - activity(left))
        : [
            ...newParents.filter(
              (parentTs) => trackedSet.has(parentTs) && !waiting.includes(parentTs),
            ),
            ...waiting,
          ];
    const toCheck = order.slice(0, maxThreads);
    const carried = order.slice(maxThreads);
    const unchecked = [...carried];
    const retry: string[] = [];
    for (const [position, parentTs] of toCheck.entries()) {
      if (budget.left <= 0) {
        unchecked.unshift(...toCheck.slice(position));
        break;
      }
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
        budget,
      );
      checked += 1;
      const fresh = replies.messages.filter(
        (message) => message.ts !== parentTs && (known === "0" || compareTs(message.ts, known) > 0),
      );
      for (const message of fresh) byTs.set(message.ts, message);
      const top = newest(fresh);
      if (top !== null) threads[parentTs] = top;
      if (replies.cut) {
        // Not found: the thread is gone. Anything else is reported and the thread is checked again, after the others.
        if (replies.cut.reason === "permission" && replies.cut.detail === "thread_not_found")
          delete threads[parentTs];
        else {
          retry.push(parentTs);
          if (replies.cut.reason !== "call_cap") cuts.push(replies.cut);
        }
        if (replies.cut.reason === "rate_limited" || replies.cut.reason === "call_cap") {
          unchecked.unshift(...toCheck.slice(position + 1));
          break;
        }
      }
    }
    // What was not checked comes first next time, what was cut comes after it.
    queue = [...new Set([...unchecked, ...retry])].filter(
      (parentTs) => threads[parentTs] !== undefined,
    );
    if (unchecked.length > 0)
      cuts.push({
        reason: budget.left <= 0 ? "call_cap" : "thread_cap",
        detail: String(unchecked.length),
      });
  }

  // The marker moves only when the range of the history is whole (a plan limit counts: what it hides can never be read).
  let next: ReadMarker;
  if (history.cut === null) {
    const candidates = [marker.readUntil, marker.backlog?.newest ?? null, top].filter(
      (ts): ts is string => ts !== null,
    );
    const readUntil = candidates.reduce<string | null>(
      (high, ts) => (high === null || compareTs(ts, high) > 0 ? ts : high),
      null,
    );
    next = { readUntil, backlog: null, threads, threadQueue: queue };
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
      threadQueue: queue,
    };
  }

  const messages = [...byTs.values()].sort((left, right) => compareTs(left.ts, right.ts));
  return {
    messages,
    marker: next,
    complete: cuts.length === 0,
    cuts,
    threads: { checked, tracked: Object.keys(threads).length, windowMs: threadWindowMs },
    editsAndDeletions: "not_covered",
    visibleTo: [caller.connection.id],
  };
}

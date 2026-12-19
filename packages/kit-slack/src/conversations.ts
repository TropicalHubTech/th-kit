// Conversations and people, read with the requester's own token: Slack decides what that person may see.
import type { Caller } from "./caller.ts";
import { SlackError } from "./errors.ts";
import type { ConversationKind } from "./types.ts";
import { kindOfConversation } from "./messages.ts";
import { cutOf, type Cut } from "./reading.ts";
import { CAPABILITY_OF_KIND, SLACK_CAPABILITIES } from "./scopes.ts";
import { isObject } from "./transport.ts";

export interface SlackConversation {
  id: string;
  kind: ConversationKind;
  name: string | null;
  isArchived: boolean;
  /** What Slack says to the asking token; null when it did not say. Membership is decided by `conversations.members`, never by this. */
  isMember: boolean | null;
  /** Earlier names (`previous_names`): a renamed conversation is still recognized by them. */
  previousNames: string[];
  /** A Slack Connect channel shared with another organization (`is_ext_shared`). */
  isExternal: boolean;
  /** Shared between workspaces in some way (`is_shared`): external, or inside one organization. */
  isShared: boolean;
  /** For a direct message: the other person. */
  peerId: string | null;
  /**
   * Whether the conversation has guests. Slack has no channel-level field for it: this is derived from the members and their
   * `is_restricted` flag, so `"unknown"` is the honest answer when the members were not all read.
   */
  hasGuests: boolean | "unknown";
}

export interface SlackPerson {
  id: string;
  teamId: string | null;
  name: string | null;
  displayName: string | null;
  realName: string | null;
  /** Only with the `users:read.email` scope. */
  email: string | null;
  isBot: boolean;
  isDeleted: boolean;
  /** A guest (`is_restricted`), single-channel or multi-channel. */
  isGuest: boolean;
  isSingleChannelGuest: boolean;
  /** From another workspace and in no shared channel visible to the app (`is_stranger`). */
  isStranger: boolean;
}

/** Members read to answer "has guests" before it answers `"unknown"`. */
export const GUEST_CHECK_MEMBERS_MAX = 200;
const MEMBER_PAGES_MAX = 50;

const str = (value: unknown): string | null =>
  typeof value === "string" && value !== "" ? value : null;

export function toPerson(raw: unknown): SlackPerson | null {
  if (!isObject(raw)) return null;
  const id = str(raw.id);
  if (!id) return null;
  const profile = isObject(raw.profile) ? raw.profile : {};
  return {
    id,
    teamId: str(raw.team_id),
    name: str(raw.name),
    displayName: str(profile.display_name),
    realName: str(raw.real_name) ?? str(profile.real_name),
    email: str(profile.email),
    isBot: raw.is_bot === true,
    isDeleted: raw.deleted === true,
    isGuest: raw.is_restricted === true,
    isSingleChannelGuest: raw.is_ultra_restricted === true,
    isStranger: raw.is_stranger === true,
  };
}

export async function getPerson(caller: Caller, userId: string): Promise<SlackPerson> {
  const body = await caller.call("users.info", { user: userId }, "read");
  const person = toPerson(body.user);
  if (!person)
    throw new SlackError({
      kind: "not_found",
      operation: "users.info",
      hint: "Slack returned no person.",
    });
  return person;
}

/**
 * Every member id, to the end, or null when it is not certain to be the end: more than `limit` members, too many pages, a repeated
 * cursor, or an answer with no list. Never partial in silence: Slack may return fewer than asked without being at the end.
 */
export async function membersOf(
  caller: Caller,
  channelId: string,
  limit = 5_000,
): Promise<string[] | null> {
  const members: string[] = [];
  const seenCursors = new Set<string>();
  let cursor = "";
  for (let page = 0; page < MEMBER_PAGES_MAX; page++) {
    const body = await caller.call(
      "conversations.members",
      { channel: channelId, limit: 200, ...(cursor ? { cursor } : {}) },
      "read",
    );
    if (!Array.isArray(body.members)) return null;
    for (const member of body.members) if (typeof member === "string") members.push(member);
    if (members.length > limit) return null;
    const meta = isObject(body.response_metadata) ? body.response_metadata : {};
    const next = typeof meta.next_cursor === "string" ? meta.next_cursor : "";
    if (next === "") return members;
    if (seenCursors.has(next)) return null;
    seenCursors.add(next);
    cursor = next;
  }
  return null;
}

async function guestsOf(caller: Caller, channelId: string): Promise<boolean | "unknown"> {
  try {
    const members = await membersOf(caller, channelId, GUEST_CHECK_MEMBERS_MAX);
    if (members === null) return "unknown";
    let readAll = true;
    for (const member of members) {
      try {
        const person = await getPerson(caller, member);
        if (person.isGuest || person.isSingleChannelGuest) return true;
      } catch {
        readAll = false;
      }
    }
    return readAll ? false : "unknown";
  } catch {
    return "unknown";
  }
}

export async function getConversation(
  caller: Caller,
  channelId: string,
  options: { checkGuests?: boolean } = {},
): Promise<SlackConversation> {
  const body = await caller.call("conversations.info", { channel: channelId }, "read");
  const raw = isObject(body.channel) ? body.channel : null;
  const kind = raw ? kindOfConversation(raw) : null;
  if (!raw || !kind)
    throw new SlackError({
      kind: "not_found",
      operation: "conversations.info",
      hint: "Slack returned no conversation.",
    });
  const guests =
    options.checkGuests && kind !== "im" ? await guestsOf(caller, channelId) : ("unknown" as const);
  return {
    id: str(raw.id) ?? channelId,
    kind,
    name: str(raw.name),
    isArchived: raw.is_archived === true,
    isMember: typeof raw.is_member === "boolean" ? raw.is_member : null,
    previousNames: Array.isArray(raw.previous_names)
      ? raw.previous_names.filter((name): name is string => typeof name === "string")
      : [],
    isExternal: raw.is_ext_shared === true,
    isShared: raw.is_shared === true,
    peerId: kind === "im" ? str(raw.user) : null,
    hasGuests: guests,
  };
}

/** The names a conversation is known by, to recognize an excluded one whose id changed. */
export const namesOf = (info: SlackConversation): string[] =>
  [info.name, ...info.previousNames].filter((name): name is string => name !== null);

/** What `conversations.list` says of one conversation the asking token sees: channel data, never a message. */
export interface ConversationSummary {
  id: string;
  kind: ConversationKind;
  /** Null for a direct message (Slack gives it no name). */
  name: string | null;
  isPrivate: boolean;
  isExternallyShared: boolean;
  /** Whether the person is in it. Slack lists public channels the person has not joined too. */
  isMember: boolean;
  /** For a direct message: the other person's id (`user`). */
  peerId: string | null;
}

export interface ConversationsPage {
  items: ConversationSummary[];
  /** Give it back as `cursor` to go on; null: the end of the list. After a failed page it is that page's cursor. */
  nextCursor: string | null;
  /** True only when nothing was cut: a failed page or the page ceiling is a cut, never silence. */
  complete: boolean;
  cuts: Cut[];
}

export interface ConversationsOptions {
  /** Default: the kinds whose `:read` scope the token holds. */
  types?: readonly ConversationKind[];
  cursor?: string;
  /** Asked of Slack per page: 1 to 999 (Slack wants under 1000 and recommends 200). Default 200. */
  pageSize?: number;
  /** Pages one call reads. Default 5. */
  maxPages?: number;
}

/**
 * The conversations the person's own token sees, with `conversations.list` (Tier 2; `channels:read`, `groups:read`, `im:read`,
 * `mpim:read`): unlike `users.conversations` it also lists the public channels the person has not joined, which is what choosing
 * what to hear needs. Archived ones are left out. Slack applies that filter after cutting the page, so a page may come back empty
 * with a cursor: only an empty `next_cursor` is the end. A page that fails ends the call with what was read and its cursor.
 */
export async function listConversations(
  caller: Caller,
  options: ConversationsOptions = {},
): Promise<ConversationsPage> {
  const known = Object.keys(CAPABILITY_OF_KIND) as ConversationKind[];
  // A kind is listed with its `:read` scope (the other scope of its capability is for history).
  const kinds =
    options.types ??
    known.filter((kind) =>
      SLACK_CAPABILITIES[CAPABILITY_OF_KIND[kind]].userScopes.some(
        (scope) => scope.endsWith(":read") && caller.connection.scopes.includes(scope),
      ),
    );
  if (options.types?.length === 0 || kinds.some((kind) => !known.includes(kind)))
    throw new SlackError({
      kind: "validation",
      operation: "input",
      hint: "types lists public_channel, private_channel, im or mpim.",
    });
  const size = Math.min(999, Math.max(1, Math.floor(options.pageSize ?? 200)));
  const items: ConversationSummary[] = [];
  const cuts: Cut[] = [];
  let cursor = options.cursor ?? "";
  for (let page = 0; page < (options.maxPages ?? 5); page++) {
    let body;
    try {
      body = await caller.call(
        "conversations.list",
        {
          types: kinds.join(","),
          exclude_archived: true,
          limit: size,
          ...(cursor ? { cursor } : {}),
        },
        "read",
      );
    } catch (error) {
      const cut = cutOf(error);
      if (cut === null) throw error;
      return { items, nextCursor: cursor || null, complete: false, cuts: [cut] };
    }
    for (const raw of Array.isArray(body.channels) ? body.channels : []) {
      const kind = isObject(raw) ? kindOfConversation(raw) : null;
      if (!isObject(raw) || !kind || !str(raw.id)) continue;
      items.push({
        id: raw.id as string,
        kind,
        name: str(raw.name),
        isPrivate: kind !== "public_channel",
        isExternallyShared: raw.is_ext_shared === true,
        // A private conversation the token lists is one the person is in; Slack leaves the flag out of a direct message.
        isMember: kind === "public_channel" ? raw.is_member === true : raw.is_member !== false,
        peerId: kind === "im" ? str(raw.user) : null,
      });
    }
    const meta = isObject(body.response_metadata) ? body.response_metadata : {};
    cursor = typeof meta.next_cursor === "string" ? meta.next_cursor : "";
    if (cursor === "") return { items, nextCursor: null, complete: true, cuts };
  }
  cuts.push({ reason: "page_cap", detail: String(options.maxPages ?? 5) });
  return { items, nextCursor: cursor || null, complete: false, cuts };
}

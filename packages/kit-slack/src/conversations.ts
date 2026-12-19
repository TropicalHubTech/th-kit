// Conversations and people, read with the requester's own token: Slack decides what that person may see.
import type { Caller } from "./caller.ts";
import { SlackError, isSlackError } from "./errors.ts";
import { kindOfConversation } from "./messages.ts";
import { isObject } from "./transport.ts";
import type { ConversationKind } from "./types.ts";

export interface SlackConversation {
  id: string;
  kind: ConversationKind;
  name: string | null;
  isArchived: boolean;
  /** Null when Slack did not say: for a private conversation that is "not known", never "a member". */
  isMember: boolean | null;
  /** Earlier names (`previous_names`): a renamed conversation is still recognized by them. */
  previousNames: string[];
  /** A Slack Connect channel shared with another organization (`is_ext_shared`). */
  isExternal: boolean;
  /** Shared between workspaces in some way (`is_shared`): external, or inside one organization. */
  isShared: boolean;
  isOrgShared: boolean;
  isPendingExternal: boolean;
  sharedTeamIds: string[];
  /** For a direct message: the other person. */
  peerId: string | null;
  memberCount: number | null;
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

/** Every member id, to the end, or null when it was cut at `limit` members. Never partial in silence. */
export async function membersOf(
  caller: Caller,
  channelId: string,
  limit = 5_000,
): Promise<string[] | null> {
  const members: string[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < MEMBER_PAGES_MAX; page++) {
    const body = await caller.call(
      "conversations.members",
      { channel: channelId, limit: 200, ...(cursor ? { cursor } : {}) },
      "read",
    );
    if (Array.isArray(body.members))
      for (const member of body.members) if (typeof member === "string") members.push(member);
    if (members.length > limit) return null;
    const meta = isObject(body.response_metadata) ? body.response_metadata : {};
    const next = typeof meta.next_cursor === "string" ? meta.next_cursor : "";
    if (next === "") return members;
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
  const body = await caller.call(
    "conversations.info",
    { channel: channelId, include_num_members: true },
    "read",
  );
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
    isOrgShared: raw.is_org_shared === true,
    isPendingExternal: raw.is_pending_ext_shared === true,
    sharedTeamIds: Array.isArray(raw.shared_team_ids)
      ? raw.shared_team_ids.filter((id): id is string => typeof id === "string")
      : [],
    peerId: kind === "im" ? str(raw.user) : null,
    memberCount: typeof raw.num_members === "number" ? raw.num_members : null,
    hasGuests: guests,
  };
}

export type Membership = "member" | "not_member" | "unknown";

/**
 * Whether the person is in the conversation, from what Slack answered about it with the person's own token. A private channel or a
 * group direct message needs `is_member: true`: an answer without the field is "not known", not "a member". A one-to-one message is
 * answered only to its two people.
 */
export function membershipOf(info: SlackConversation): Membership {
  if (info.kind !== "private_channel" && info.kind !== "mpim") return "member";
  return info.isMember === true ? "member" : info.isMember === false ? "not_member" : "unknown";
}

/** The names a conversation is known by, to recognize an excluded one whose id changed. */
export const namesOf = (info: SlackConversation): string[] =>
  [info.name, ...info.previousNames].filter((name): name is string => name !== null);

/** The members of a direct conversation that are not the person, for the direct-peers filter. Null when unreadable. */
export async function directPeers(
  caller: Caller,
  channelId: string,
  kind: ConversationKind,
): Promise<string[] | null> {
  try {
    if (kind === "im") {
      const info = await getConversation(caller, channelId);
      return info.peerId === null ? null : [info.peerId];
    }
    const members = await membersOf(caller, channelId);
    return members === null
      ? null
      : members.filter((member) => member !== caller.connection.slackUserId);
  } catch (error) {
    if (isSlackError(error)) return null;
    throw error;
  }
}

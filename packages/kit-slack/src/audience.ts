// WHO MAY SEE A MESSAGE. The one place that decides it, as functions over what Slack said, so the rules can be read and proved one by
// one. Every rule fails closed: when it is not certain who may see a message, nobody receives it.
//
// A private channel, a direct message and a group direct message: who is in it is read from Slack when the decision is made
// (`peopleIn`), never remembered, and crossed with the connections by `standingOf`. A public channel: Slack sends an event once per
// app and names ONE installation in its `authorizations`; the full list of who may see it comes from `apps.event.authorizations.list`
// with the app-level token (it is what keeps a guest who is not in a public channel from receiving it).
import type { Caller } from "./caller.ts";
import { membersOf } from "./conversations.ts";
import { isSlackError } from "./errors.ts";
import { directPeersAllow, listenRefusal } from "./listening.ts";
import { isObject, type Transport } from "./transport.ts";
import type {
  ConnectionStore,
  ConversationKind,
  SlackAppConfig,
  SlackConnection,
} from "./types.ts";
import { limiterKeyOf, resolveSecret } from "./credentials.ts";
import { isOwnerId } from "./ids.ts";

const nonEmptyValue = (value: unknown): boolean =>
  typeof value === "string"
    ? value !== ""
    : value !== null && value !== undefined && value !== false;

/**
 * What a connection store holds for one app and workspace, kept to exactly that: a store is not taken at its word. A connection is
 * of this app and this workspace, its id is the one its own fields make (`appId:teamId:slackUserId`) and it has an owner. Its status
 * and listening are judged by whoever asks.
 */
export async function connectionsOf(
  store: ConnectionStore,
  app: { appId: string; teamId: string },
): Promise<SlackConnection[]> {
  return (await store.listByTeam(app.appId, app.teamId)).filter(
    (connection) =>
      connection.appId === app.appId &&
      connection.teamId === app.teamId &&
      connection.id === `${connection.appId}:${connection.teamId}:${connection.slackUserId}` &&
      isOwnerId(connection.ownerId),
  );
}

export interface AuthorizationEntry {
  teamId: string;
  userId: string;
  isBot: boolean;
}

export type Authorizations =
  | { complete: true; entries: AuthorizationEntry[] }
  | { complete: false; reason: string };

/** A page of this many entries or more that names no continuation is not trusted to be the end. */
export const AUTHORIZATION_FULL_PAGE = 100;

/** The pages of the list that are followed before giving up. */
export const AUTHORIZATION_PAGES_MAX = 20;

/**
 * The FULL list for an event: every page, to the end. A list read in part is "I do not know who may see it". Never cached: the
 * person who left a private channel a second ago must not receive the next message because an old list said so.
 */
export async function fetchAuthorizations(
  transport: Transport,
  app: SlackAppConfig,
  eventContext: string | null,
): Promise<Authorizations> {
  if (eventContext === null || eventContext === "")
    return { complete: false, reason: "no_event_context" };
  const entries: AuthorizationEntry[] = [];
  const seenCursors = new Set<string>();
  let cursor: string | null = null;
  try {
    const token = await resolveSecret(app.appToken);
    for (let page = 0; page < AUTHORIZATION_PAGES_MAX; page++) {
      const body = await transport.call({
        method: "apps.event.authorizations.list",
        token,
        access: "read",
        limiterKey: limiterKeyOf(app, "apps.event.authorizations.list"),
        params: { event_context: eventContext, ...(cursor ? { cursor } : {}) },
      });
      if (!Array.isArray(body.authorizations)) return { complete: false, reason: "bad_page" };
      for (const raw of body.authorizations) {
        if (!isObject(raw)) return { complete: false, reason: "bad_page" };
        const entry: AuthorizationEntry = {
          teamId: typeof raw.team_id === "string" ? raw.team_id : "",
          userId: typeof raw.user_id === "string" ? raw.user_id : "",
          isBot: raw.is_bot === true,
        };
        // A person with no user id cannot be matched to a connection: the list is not usable, not a smaller list.
        if (!entry.isBot && entry.userId === "")
          return { complete: false, reason: "entry_without_user" };
        entries.push(entry);
      }
      // Slack's page names its continuation in `response_metadata.next_cursor`, and the method's page also shows `cursor_next`: both
      // are read. A continuation under any other name, or a `has_more` with nowhere to go, is a list that is not whole.
      const meta = isObject(body.response_metadata) ? body.response_metadata : {};
      const nextOf = (value: unknown) => (typeof value === "string" ? value : "");
      const next = nextOf(meta.next_cursor) || nextOf(body.cursor_next) || nextOf(body.next_cursor);
      if (next === "") {
        if (body.has_more === true || meta.has_more === true)
          return { complete: false, reason: "continuation_unknown" };
        const stray = [...Object.keys(body), ...Object.keys(meta)].some(
          (key) =>
            /cursor|continuation|next_page|offset/i.test(key) &&
            key !== "next_cursor" &&
            key !== "cursor_next" &&
            nonEmptyValue(key in body ? body[key] : meta[key]),
        );
        if (stray) return { complete: false, reason: "continuation_unknown" };
        // A full page that ends with no continuation may be a page that was cut: the page size is not documented, so a page this
        // big is not taken as the end.
        if (body.authorizations.length >= AUTHORIZATION_FULL_PAGE)
          return { complete: false, reason: "full_page_without_continuation" };
        return { complete: true, entries };
      }
      if (seenCursors.has(next)) return { complete: false, reason: "repeated_cursor" };
      seenCursors.add(next);
      cursor = next;
    }
    return { complete: false, reason: "too_many_pages" };
  } catch (error) {
    return { complete: false, reason: isSlackError(error) ? `${error.kind}` : "failed" };
  }
}

export type DropReason =
  | "visibility_unknown"
  | "no_connection_listening"
  | "no_authorization_matches"
  | "not_listened"
  | "direct_peer_not_allowed"
  | "not_a_member"
  | "membership_unverified";

/**
 * The connections an authorization list names (a public channel). A connection is named only by the EXACT triple of the app that
 * received the event, the workspace and the person (a user id alone repeats across workspaces); a bot authorization names no
 * person; and a connection that is not active hears nothing.
 */
export function audienceOf(input: {
  appId: string;
  authorizations: Authorizations;
  candidates: readonly SlackConnection[];
}): { visibleTo: SlackConnection[]; dropped: DropReason | null } {
  const { authorizations } = input;
  if (!authorizations.complete) return { visibleTo: [], dropped: "visibility_unknown" };
  const named = new Set<string>();
  for (const entry of authorizations.entries) {
    if (entry.isBot) continue;
    if (entry.teamId === "" || entry.userId === "") continue;
    named.add(`${input.appId}:${entry.teamId}:${entry.userId}`);
  }
  const visibleTo = input.candidates.filter(
    (connection) => connection.status === "active" && named.has(connection.id),
  );
  return { visibleTo, dropped: visibleTo.length === 0 ? "no_authorization_matches" : null };
}

/**
 * Everybody in a private channel, a direct message or a group direct message, read from Slack NOW, to the end, with the token of ONE
 * connected person. `hint` (a Slack user id) only says whom to ask first and is never believed: the list is judged by who it holds.
 * A person who cannot read it, or who is not in it, passes the question to the next. Three answers: the list; `[]` when EVERY person
 * asked said they are not in it (Slack answered: nobody asked is confirmed in it); null when it is not known (a list that is not
 * whole, a failure that is not about the person such as Slack down, a limit or a token that stopped working, or nobody to ask), and
 * nobody is delivered on it.
 */
export async function peopleIn(input: {
  callers: (connectionId: string) => Promise<Caller>;
  candidates: readonly SlackConnection[];
  channelId: string;
  hint?: string | null;
}): Promise<string[] | null> {
  const { candidates, hint } = input;
  const ordered = [
    ...candidates.filter((connection) => connection.slackUserId === hint),
    ...candidates.filter((connection) => connection.slackUserId !== hint),
  ];
  let unanswered = ordered.length === 0;
  for (const candidate of ordered) {
    let people: string[] | null;
    try {
      people = await membersOf(await input.callers(candidate.id), input.channelId);
    } catch (error) {
      // Not found or forbidden: the person is not in it. A token that does not work says nothing about it, and the next is asked.
      // Anything else is not about the person.
      if (isNotMember(error)) continue;
      if (!isSlackError(error, "auth") && !isSlackError(error, "missing_scope")) return null;
      unanswered = true;
      continue;
    }
    if (people === null) return null;
    if (people.includes(candidate.slackUserId)) return people;
    // Read by the person and not holding them: Slack contradicts itself, which is not an answer.
    unanswered = true;
  }
  return unanswered ? null : [];
}

/** Slack answers a conversation the person is not in with these two codes: an answer, not a failure. Any other refusal says nothing about it. */
export const isNotMember = (error: unknown): boolean =>
  isSlackError(error) && (error.code === "channel_not_found" || error.code === "not_in_channel");

export type Standing =
  | "in"
  | "not_listened"
  | "not_a_member"
  | "direct_peer_not_allowed"
  | "membership_unverified";

/**
 * The one rule for "this connection is in this conversation and what it chose allows it": used to deliver, to judge a delivery again,
 * to tell who still listens, to recheck an audience and before every read. `people` is everybody in the conversation read now, and
 * is needed (null: not known) for every kind but a public channel. A direct conversation is heard only with the people the connection
 * allows: every member that is not the person must be listed.
 */
export function standingOf(
  connection: SlackConnection,
  conversation: { id: string; kind: ConversationKind | null; names?: readonly string[] },
  people: readonly string[] | null,
): Standing {
  // A kind the event did not state (or stated against the conversation's own id) is never taken for a public one: it is private, and
  // judged as every private kind its id allows, so the person is in only if they are in as each of them.
  if (conversation.kind === null) {
    const kinds: ConversationKind[] = conversation.id.startsWith("D")
      ? ["im"]
      : conversation.id.startsWith("G")
        ? ["private_channel", "mpim"]
        : ["private_channel"];
    for (const kind of kinds) {
      const standing = standingOf(connection, { ...conversation, kind }, people);
      if (standing !== "in") return standing;
    }
    return "in";
  }
  if (listenRefusal(connection, conversation) !== null) return "not_listened";
  if (conversation.kind === "public_channel") return "in";
  if (people === null) return "membership_unverified";
  if (!people.includes(connection.slackUserId)) return "not_a_member";
  const isDirect = conversation.kind === "im" || conversation.kind === "mpim";
  const others = people.filter((member) => member !== connection.slackUserId);
  return isDirect && !directPeersAllow(connection, others) ? "direct_peer_not_allowed" : "in";
}

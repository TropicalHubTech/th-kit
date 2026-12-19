// WHO MAY SEE A MESSAGE. The one place that decides it, as pure functions over what Slack said, so the rules can be read and
// proved one by one.
//
// Slack sends an event once per app, and its `authorizations` field names ONE installation the event is visible to. The full
// list comes from `apps.event.authorizations.list`, with the app-level token, for that event. Every rule fails closed: when it
// is not certain who may see a message, nobody receives it.
import { isSlackError } from "./errors.ts";
import { directPeersAllow, listenRefusal } from "./listening.ts";
import { isObject, type Transport } from "./transport.ts";
import type { ConversationKind, SlackAppConfig, SlackConnection } from "./types.ts";
import { limiterKeyOf, resolveSecret } from "./credentials.ts";

const nonEmptyValue = (value: unknown): boolean =>
  typeof value === "string"
    ? value !== ""
    : value !== null && value !== undefined && value !== false;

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
  | "kind_unknown"
  | "not_listened"
  | "direct_peer_not_allowed"
  | "direct_lookup_failed"
  | "not_a_member"
  | "membership_unverified";

/**
 * Rules 1 to 4: the connections an authorization list names. A connection is named only by the EXACT triple of the app that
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

/** Rule 5: of the connections that may see it, the ones that chose to hear this conversation. */
export function heardBy(
  connections: readonly SlackConnection[],
  conversation: { id: string; kind: ConversationKind | null },
): SlackConnection[] {
  return connections.filter((connection) => listenRefusal(connection, conversation) === null);
}

/**
 * Rule 6: a direct conversation is heard only with the people the connection allows. `lookup` returns the members that are not
 * the person, with the person's own token, or null when it cannot be read: then that connection hears nothing.
 */
export async function heardWithPeers(
  connections: readonly SlackConnection[],
  lookup: (connection: SlackConnection) => Promise<readonly string[] | null>,
): Promise<{ allowed: SlackConnection[]; dropped: DropReason | null }> {
  const allowed: SlackConnection[] = [];
  let dropped: DropReason | null = null;
  for (const connection of connections) {
    if (connection.listening.directPeers === undefined) {
      allowed.push(connection);
      continue;
    }
    let others: readonly string[] | null = null;
    try {
      others = await lookup(connection);
    } catch {
      others = null;
    }
    if (others === null) dropped = "direct_lookup_failed";
    else if (directPeersAllow(connection, others)) allowed.push(connection);
    else dropped ??= "direct_peer_not_allowed";
  }
  return { allowed, dropped: allowed.length === 0 ? dropped : null };
}

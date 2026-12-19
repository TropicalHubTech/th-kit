// What a connection hears. Declared per connection; anything outside is dropped before it becomes the project's data.
import { SlackDeclarationError } from "./errors.ts";
import { CAPABILITY_OF_KIND } from "./scopes.ts";
import type { ConversationKind, ListeningSpec, SlackConnection } from "./types.ts";

const KINDS = Object.keys(CAPABILITY_OF_KIND) as ConversationKind[];
const ID = /^[A-Z][A-Z0-9]{1,30}$/;

/** Checks a listening declaration and says what to fix. */
export function defineListening(spec: ListeningSpec): ListeningSpec {
  for (const kind of spec.kinds)
    if (!KINDS.includes(kind))
      throw new SlackDeclarationError(
        `listening kind "${String(kind)}" is unknown: use ${KINDS.join(", ")}`,
      );
  if (spec.channels?.length === 0)
    throw new SlackDeclarationError(
      "listening.channels is empty: leave it out to hear every channel of the kinds, or list the channels",
    );
  for (const [name, ids] of [
    ["channels", spec.channels],
    ["excludeChannels", spec.excludeChannels],
    ["directPeers", spec.directPeers],
  ] as const)
    for (const id of ids ?? [])
      if (!ID.test(id))
        throw new SlackDeclarationError(`listening.${name} has "${id}", which is not a Slack id`);
  // `excludedNames` is the kit's own note: it is never taken from the declaration.
  return {
    kinds: [...new Set(spec.kinds)],
    ...(spec.channels ? { channels: [...spec.channels] } : {}),
    ...(spec.excludeChannels ? { excludeChannels: [...spec.excludeChannels] } : {}),
    ...(spec.directPeers ? { directPeers: [...spec.directPeers] } : {}),
  };
}

export type ListenRefusal =
  | "not_active"
  | "kind_not_heard"
  | "channel_not_heard"
  | "channel_excluded"
  | "scope_missing";

/**
 * The cheap part of the rules, with no network: the connection is active, hears this kind and this channel, and holds the scope
 * the kind needs. `kind` null (unknown yet) passes the kind check: it is decided again once the kind is known, but the channels the person chose still refuse by id
 * when the person hears no direct conversation.
 */
export function listenRefusal(
  connection: SlackConnection,
  conversation: {
    id: string;
    kind: ConversationKind | null;
    /** The names the conversation is known by, once it was read: an excluded one is recognized by name when its id changed. */
    names?: readonly string[];
  },
): ListenRefusal | null {
  if (connection.status !== "active") return "not_active";
  const { listening } = connection;
  if (listening.excludeChannels?.includes(conversation.id)) return "channel_excluded";
  if (conversation.names?.some((name) => listening.excludedNames?.includes(name)))
    return "channel_excluded";
  const { kind } = conversation;
  if (kind !== null) {
    if (!listening.kinds.includes(kind)) return "kind_not_heard";
    if (!connection.scopes.includes(historyScopeOf(kind))) return "scope_missing";
  } else if (listening.kinds.length === 0) return "kind_not_heard";
  // The channels the person chose apply to everything but a direct conversation. A conversation of unknown kind may be a direct
  // one only for somebody who hears direct conversations: for anybody else its id is judged like a channel's.
  const direct =
    kind === null
      ? listening.kinds.some((k) => k === "im" || k === "mpim")
      : kind === "im" || kind === "mpim";
  if (!direct && listening.channels && !listening.channels.includes(conversation.id))
    return "channel_not_heard";
  return null;
}

const historyScopeOf = (kind: ConversationKind): string =>
  ({
    public_channel: "channels:history",
    private_channel: "groups:history",
    im: "im:history",
    mpim: "mpim:history",
  })[kind];

/**
 * The people a direct conversation needs to be heard with. `others` are the members that are not the person. Absent `directPeers`:
 * anyone. Every other member must be listed.
 */
export function directPeersAllow(connection: SlackConnection, others: readonly string[]): boolean {
  const allowed = connection.listening.directPeers;
  if (allowed === undefined) return true;
  return others.length > 0 && others.every((member) => allowed.includes(member));
}

// What each capability needs, from the "Required scopes" of each method page and the events pages of docs.slack.dev. Scopes only
// add up: a new capability needs the person to authorize again, and the old token keeps the old scopes. So the check always
// reads the scopes of the token of each connection.
export type SlackCapability =
  | "public_channels"
  | "private_channels"
  | "direct_messages"
  | "group_direct_messages"
  | "people"
  | "people_email"
  | "send"
  | "send_direct"
  | "react"
  | "files_read"
  | "files_write";

export interface CapabilitySpec {
  /** What the person authorizes (`user_scope`). */
  userScopes: readonly string[];
  /** The event the app subscribes to on behalf of users, when the capability is about listening. */
  userEvent?: string;
  /**
   * Events that say somebody may no longer see a conversation. Slack's manifest validator accepts only the events a person's token
   * can be subscribed to: `channel_converted_to_private` is refused ("Invalid user event types"), so it is never emitted.
   */
  accessEvents?: readonly string[];
  /** What it allows, in one line. */
  summary: string;
}

export const SLACK_CAPABILITIES: Readonly<Record<SlackCapability, CapabilitySpec>> = {
  public_channels: {
    userScopes: ["channels:history", "channels:read"],
    userEvent: "message.channels",
    accessEvents: [
      "member_left_channel",
      "channel_left",
      "channel_archive",
      "channel_deleted",
      "channel_id_changed",
    ],
    summary: "read and listen to public channels",
  },
  private_channels: {
    userScopes: ["groups:history", "groups:read"],
    userEvent: "message.groups",
    accessEvents: [
      "member_left_channel",
      "group_left",
      "group_archive",
      "group_deleted",
      "channel_id_changed",
    ],
    summary: "read and listen to the private channels the person is in",
  },
  direct_messages: {
    userScopes: ["im:history", "im:read"],
    userEvent: "message.im",
    summary: "read and listen to the direct messages of the person",
  },
  group_direct_messages: {
    userScopes: ["mpim:history", "mpim:read"],
    userEvent: "message.mpim",
    summary: "read and listen to the group direct messages of the person",
  },
  people: { userScopes: ["users:read"], summary: "read people (names, guest flags)" },
  people_email: {
    userScopes: ["users:read", "users:read.email"],
    summary: "read people with their e-mail address",
  },
  send: { userScopes: ["chat:write"], summary: "send, edit and delete messages as the person" },
  send_direct: {
    userScopes: ["im:write", "mpim:write"],
    summary: "open a direct message to send in it",
  },
  react: { userScopes: ["reactions:write"], summary: "add and remove reactions" },
  files_read: { userScopes: ["files:read"], summary: "download files" },
  files_write: { userScopes: ["files:write"], summary: "upload files" },
};

/** Scopes of the app-level token (`xapp-`), never of a person. */
export const APP_LEVEL_SCOPES = {
  /** `apps.connections.open`. */
  socketMode: "connections:write",
  /** `apps.event.authorizations.list`: who an event is visible to. */
  authorizations: "authorizations:read",
} as const;

/** Lifecycle events every app of this kit wants. */
export const LIFECYCLE_EVENTS = ["tokens_revoked", "app_uninstalled"] as const;

export function scopesFor(capabilities: readonly SlackCapability[]): string[] {
  return [...new Set(capabilities.flatMap((name) => SLACK_CAPABILITIES[name].userScopes))].sort();
}

export interface ScopeCheck {
  ok: boolean;
  missing: { capability: SlackCapability; scopes: string[] }[];
  /** Plain text for the person or the operator: what is missing and what to do. */
  text: string;
}

/** Compares the scopes the token holds with what the capabilities need. A pure function over the scopes of ONE connection. */
export function checkScopes(
  granted: readonly string[],
  capabilities: readonly SlackCapability[],
): ScopeCheck {
  const held = new Set(granted);
  const missing: ScopeCheck["missing"] = [];
  for (const capability of new Set(capabilities)) {
    const scopes = SLACK_CAPABILITIES[capability].userScopes.filter((scope) => !held.has(scope));
    if (scopes.length > 0) missing.push({ capability, scopes });
  }
  if (missing.length === 0) return { ok: true, missing, text: "every scope is granted" };
  const lines = missing.map(
    ({ capability, scopes }) =>
      `${capability} (${SLACK_CAPABILITIES[capability].summary}) needs ${scopes.join(", ")}`,
  );
  return {
    ok: false,
    missing,
    text: `${lines.join("; ")}. The person has to connect again and accept the new scopes: the old token keeps only the old ones.`,
  };
}

/** The capability a conversation kind belongs to, for reading and listening. */
export const CAPABILITY_OF_KIND = {
  public_channel: "public_channels",
  private_channel: "private_channels",
  im: "direct_messages",
  mpim: "group_direct_messages",
} as const satisfies Record<string, SlackCapability>;

export type ConversationKind = keyof typeof CAPABILITY_OF_KIND;

/** The scopes each Web API method needs, for the hint of a `missing_scope` (Slack's own `needed` field is not documented). */
export const METHOD_SCOPES: Readonly<Record<string, readonly string[]>> = {
  "conversations.history": ["channels:history", "groups:history", "im:history", "mpim:history"],
  "conversations.replies": ["channels:history", "groups:history", "im:history", "mpim:history"],
  "conversations.info": ["channels:read", "groups:read", "im:read", "mpim:read"],
  "conversations.members": ["channels:read", "groups:read", "im:read", "mpim:read"],
  "conversations.list": ["channels:read", "groups:read", "im:read", "mpim:read"],
  "conversations.open": ["im:write", "mpim:write"],
  "users.info": ["users:read"],
  "chat.postMessage": ["chat:write"],
  "chat.update": ["chat:write"],
  "chat.delete": ["chat:write"],
  "reactions.add": ["reactions:write"],
  "reactions.remove": ["reactions:write"],
  "files.getUploadURLExternal": ["files:write"],
  "files.completeUploadExternal": ["files:write"],
  "files.info": ["files:read"],
};

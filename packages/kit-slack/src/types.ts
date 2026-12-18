import type { ConversationKind, SlackCapability } from "./scopes.ts";

export type { ConversationKind, SlackCapability };

/** What is known of one Slack app: an internal app lives in one workspace, so a project with several workspaces declares several. */
export interface SlackAppConfig {
  /** The `api_app_id` of the app (`A...`). */
  appId: string;
  /** The workspace the app was created in (`T...`). Another workspace cannot authorize an undistributed app. */
  teamId: string;
  clientId: string;
  clientSecret: string | (() => string | Promise<string>);
  /** `xapp-` token with `connections:write` (Socket Mode) and `authorizations:read` (who an event is visible to). */
  appToken: string | (() => string | Promise<string>);
  /** Only for the HTTP receiver. */
  signingSecret?: string | (() => string | Promise<string>);
}

export type ConnectionStatus = "active" | "paused" | "revoked" | "needs_reauth";

/** What a person chose to hear. Nothing is heard until a kind is listed: the default is silence. */
export interface ListeningSpec {
  /** The kinds heard. Empty: nothing. */
  kinds: readonly ConversationKind[];
  /** Public and private channels only: when set, only these channel ids are heard. Empty or absent: every channel of a heard kind. */
  channels?: readonly string[];
  /** Channels never heard, whatever else says. */
  excludeChannels?: readonly string[];
  /**
   * Direct messages and group direct messages are heard only with these people (Slack user ids). A group direct message is
   * heard only when EVERY other member is listed. Absent: any person. An empty list: nobody.
   */
  directPeers?: readonly string[];
}

/** The non-secret record of one person in one workspace through one app. The project stores it. */
export interface SlackConnection {
  /** `appId:teamId:slackUserId`: stable, so connecting again updates the same connection. */
  id: string;
  appId: string;
  teamId: string;
  /** The Slack user id of the person (`U...` or `W...`). */
  slackUserId: string;
  /** The person in the project who owns this connection. Only the owner reads, sends or hears through it. */
  ownerId: string;
  status: ConnectionStatus;
  /** The scopes the USER token holds, from the token exchange. */
  scopes: readonly string[];
  /** The bot user id when the app was installed with a bot (used to send, never to read). */
  botUserId: string | null;
  listening: ListeningSpec;
  createdAt: number;
}

/** The secrets of one connection. Only the store holds them; the kit never logs or serializes them. */
export interface SlackCredentials {
  userToken: string;
  userRefreshToken?: string | null;
  /** Epoch ms; null for a token that does not expire. */
  userExpiresAt?: number | null;
  botToken?: string | null;
  botRefreshToken?: string | null;
  botExpiresAt?: number | null;
  /** Grows with every write: `saveCredentials` is a compare-and-swap on it. */
  version: number;
}

export interface ConnectionStore {
  get(id: string): Promise<SlackConnection | null>;
  /** Every connection of an app in a workspace: the candidates of an event. */
  listByTeam(appId: string, teamId: string): Promise<SlackConnection[]>;
  listByOwner(ownerId: string): Promise<SlackConnection[]>;
  save(connection: SlackConnection): Promise<void>;
  remove(id: string): Promise<void>;
  loadCredentials(id: string): Promise<SlackCredentials | null>;
  /**
   * Stores the credentials when the stored version is `expectedVersion` (null: nothing stored yet). Returns false, changing
   * nothing, when another writer got there first: the caller reloads.
   */
  saveCredentials(
    id: string,
    credentials: SlackCredentials,
    expectedVersion: number | null,
  ): Promise<boolean>;
}

/** What an OAuth start remembers until the person comes back. */
export interface OAuthState {
  appId: string;
  ownerId: string;
  expiresAt: number;
}

export interface OAuthStateStore {
  put(state: string, value: OAuthState): Promise<void>;
  /** Returns the value and deletes it in one step (atomic): a state works once. */
  take(state: string): Promise<OAuthState | null>;
}

/** A page of a listing. */
export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

export type SlackLogger = (entry: Record<string, string | number | boolean | null>) => void;

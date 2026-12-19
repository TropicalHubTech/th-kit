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
  listening: ListeningSpec;
  createdAt: number;
  /** Grows by one with every write: `ConnectionStore.put` is a compare-and-swap on it. 1 for a new connection. */
  version: number;
}

/** The secrets of one connection. Only the store holds them; the kit never logs or serializes them. */
export interface SlackCredentials {
  userToken: string;
  userRefreshToken?: string | null;
  /** Epoch ms; null for a token that does not expire. */
  userExpiresAt?: number | null;
  /** Grows with every write: `saveCredentials` is a compare-and-swap on it. */
  version: number;
}

export interface ConnectionStore {
  get(id: string): Promise<SlackConnection | null>;
  /** Every connection of an app in a workspace: the candidates of an event. */
  listByTeam(appId: string, teamId: string): Promise<SlackConnection[]>;
  listByOwner(ownerId: string): Promise<SlackConnection[]>;
  /**
   * Writes the connection only when the stored one has `expectedVersion` (null: nothing is stored under this id). `connection.version`
   * is already the new one (`expectedVersion + 1`, or 1). Returns false, changing nothing, when somebody else wrote first or the
   * connection is gone: the caller reads again and decides. This is how a pause, a listening change, a revocation and a removal
   * that happen together never undo each other, and a removed connection never comes back.
   * Run `runConnectionStoreConformance` (from `@tropicalhub/kit-slack/testing`) against your implementation.
   */
  put(connection: SlackConnection, expectedVersion: number | null): Promise<boolean>;
  /** Always removes, with its credentials: a removal wins over any write racing it. */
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

/** What the project's journal keeps about an event it acknowledged: who and where, never the text. */
export interface DeliveryJournalEntry {
  /** Stable for the same event (a repeat has the same id). */
  id: string;
  appId: string;
  teamId: string;
  channelId: string;
  ts: string;
  eventId: string | null;
  /** Epoch ms. */
  recordedAt: number;
}

/**
 * The project's note of what Slack was told "received" and is not delivered yet. An envelope is acknowledged only after `record`
 * resolved, so a crash between the acknowledgement and the delivery leaves an entry here, which `listen` reports through
 * `onUndelivered` at the next start. Entries hold identities only: never a message text, a file or a token.
 */
export interface DeliveryJournal {
  /** Durable when it resolves. A failure means the envelope is not acknowledged, so Slack sends it again. */
  record(entry: DeliveryJournalEntry): Promise<void>;
  /** The event was delivered, or its outcome was reported to the project. Removing an unknown id is not an error. */
  settle(id: string): Promise<void>;
  pending(): Promise<DeliveryJournalEntry[]>;
  /** The time of the last frame a socket of the app received (epoch ms), or null. Written at most every 30 seconds and at stop. */
  lastFrame(appId: string): Promise<number | null>;
  saveLastFrame(appId: string, at: number): Promise<void>;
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

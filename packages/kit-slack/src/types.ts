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
  /**
   * Channels never heard, whatever else says. Named by id, which Slack can change (`channel_id_changed`): the kit follows the event,
   * and also remembers the names of these channels (`excludedNames`) to recognize one whose id changed without the event.
   */
  excludeChannels?: readonly string[];
  /** Filled in by the kit when the listening is declared (the names of `excludeChannels` it could read); ignored on input. */
  excludedNames?: readonly string[];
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
   * Writes the connection only when the stored one has `expectedVersion` (null: nothing is stored under this id) and returns what
   * is stored now, or null, changing nothing, when somebody else wrote first or the connection is gone: the caller reads again and
   * decides. This is how a pause, a listening change, a revocation and a removal that happen together never undo each other, and a
   * removed connection never comes back.
   *
   * Versions of one id never go back, not even across a removal: `connection.version` is `expectedVersion + 1`, and a store that
   * creates (expected null) after a removal stores a version above every version the id ever had and returns that one. A write that
   * carries a version of the removed incarnation therefore never matches the new one.
   * Run `runConnectionStoreConformance` (from `@tropicalhub/kit-slack/conformance`) against your implementation.
   */
  put(connection: SlackConnection, expectedVersion: number | null): Promise<SlackConnection | null>;
  /** Always removes, with its credentials: a removal wins over any write racing it. */
  remove(id: string): Promise<void>;
  loadCredentials(id: string): Promise<SlackCredentials | null>;
  /**
   * Stores the credentials when the stored version is `expectedVersion` (null: nothing stored yet) and returns what is stored, or
   * null, changing nothing, when another writer got there first: the caller reloads. Like `put`, the version of an id never goes
   * back across a removal.
   */
  saveCredentials(
    id: string,
    credentials: SlackCredentials,
    expectedVersion: number | null,
  ): Promise<SlackCredentials | null>;
}

/**
 * What the project's journal keeps about an event it acknowledged: who and where, never the text. It holds the conversation and the
 * ts BEFORE anybody is confirmed to be in it, because a crash then must still be recoverable: the journal is the project's own store
 * (the same trust boundary as its connection store), an entry lives only until the project was told the outcome, and the dedupe
 * store and the log never get the conversation or the ts of a private conversation nobody is confirmed in. An entry belongs to the process
 * that is handling it (`instance`) for as long as its lease holds; that process renews it while it works. The lease is kept by the
 * journal, on its own clock: the kit only says how long a lease lasts.
 */
export interface DeliveryJournalEntry {
  /** Stable for the same event (a repeat has the same id). */
  id: string;
  appId: string;
  teamId: string;
  channelId: string;
  ts: string;
  eventId: string | null;
  /** The event's own clock (`event_ts`), so a recovered notice can be ordered against another about the same message. Absent in an old entry. */
  eventTs?: string | null;
  /** A new message, an edit or a deletion. */
  change: "created" | "edited" | "deleted";
  /** What the event said the conversation is, when it said: null is treated as private. */
  kind: ConversationKind | null;
  /** The connections that listen to this conversation: who the project is told it concerns. */
  connectionIds: string[];
  /** The process handling the entry. */
  instance: string;
}

/**
 * The project's note of what Slack was told "received" and is not delivered yet. An envelope is acknowledged only after `record`
 * resolved, so a crash between the acknowledgement and the delivery leaves an entry here. Two processes may share one journal at
 * the same time: each entry has one owner and a lease it renews, and whatever an owner leaves (it died, it hung, it stopped) is
 * taken over by a live process once the lease is over, and reported through `onUndelivered`. Every lease is measured by the
 * journal's own clock (a database's `now()`), never by the clock of a process: processes whose clocks differ must not take each
 * other's entries. Entries hold identities only: never a
 * message text, a file or a token. Run `runDeliveryJournalConformance` (from `@tropicalhub/kit-slack/conformance`) against yours.
 */
export interface DeliveryJournal {
  /**
   * Durable when it resolves, with a lease of `leaseMs` from now. A failure means the envelope is not acknowledged, so Slack sends it
   * again. Recording an id again is idempotent: while the stored lease holds, the entry, its owner and its lease stay as they are
   * (a repeated write never takes an entry from the process that holds it nor shortens its lease); once the lease has ended the
   * new record replaces the entry and its owner.
   */
  record(entry: DeliveryJournalEntry, leaseMs: number): Promise<void>;
  /** The event was delivered, or its outcome was reported to the project. Removing an unknown id is not an error. */
  settle(id: string): Promise<void>;
  /** Makes the lease of these entries last `leaseMs` from now, only the ones `instance` still owns (one that was taken over is left). */
  renew(instance: string, ids: readonly string[], leaseMs: number): Promise<void>;
  /**
   * Atomically gives `instance` every entry (at most `limit`) whose lease has ended, with a new lease of `leaseMs` from now, and
   * returns them. Two processes asking at the same time never get the same entry. Entries whose lease holds are never returned.
   */
  claimExpired(instance: string, leaseMs: number, limit: number): Promise<DeliveryJournalEntry[]>;
  /** Ends the lease of every entry `instance` still owns (a clean stop gives back what it did not finish). */
  release(instance: string): Promise<void>;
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

/**
 * Run `runOAuthStateStoreConformance` against yours. The store keeps what it was given exactly and hands it out once: that a state
 * has expired, or belongs to another person, is judged by `oauth.complete` from the value `take` returns (never by the store).
 */
export interface OAuthStateStore {
  put(state: string, value: OAuthState): Promise<void>;
  /** Returns the value and deletes it in one step (atomic): of two takes at the same time exactly one gets it. */
  take(state: string): Promise<OAuthState | null>;
}

/** A page of a listing. */
export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

export type SlackLogger = (entry: Record<string, string | number | boolean | null>) => void;

import type { Draft, PutDraftInput } from "./protocol.ts";

/**
 * The drafts of the accounts, on the server. Every call carries the id of the person who asks: a key of somebody else is a key that
 * does not exist. Nothing here is ever published to a channel or logged, since a draft may hold what only its owner may read.
 */
export interface DraftRepository {
  /** The drafts of the person that have not expired, the last written first. */
  list(ownerId: string): Promise<Draft[]>;
  find(ownerId: string, key: string): Promise<Draft | null>;
  /**
   * Keeps the newer of the two: a browser that comes back with an older copy does not undo what another one wrote after it. A clock
   * ahead of the server's counts as now, or its drafts would win forever. A write that is kept starts the lifetime again. Answers
   * with what stays.
   */
  put(ownerId: string, key: string, input: PutDraftInput): Promise<Draft>;
  /** False when there was none of this person by that key. */
  remove(ownerId: string, key: string): Promise<boolean>;
  /** The ones past their time, of everybody. Answers how many went. Run it in a periodic job. */
  purge(): Promise<number>;
}

export interface DraftRepositoryOptions {
  /** How long a draft lives after its last write. Default 30. */
  lifetimeDays?: number;
}

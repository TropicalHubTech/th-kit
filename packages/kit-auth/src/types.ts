import type { CodePurpose } from "./protocol.ts";

/** What signing in needs to know about an account. Users, roles and profiles stay in the application. */
export interface AccountRef {
  id: string;
  /** Lowercase, unique. */
  email: string;
  /** False for an account that may not sign in (disabled, not yet accepted, deleted). */
  active: boolean;
  /** Goes up every time all sessions of the account are ended: a session counts only while the epoch it was issued with holds. */
  epoch: number;
}

/**
 * The application's accounts. `findByEmail` receives the address already trimmed and lowercased. Whatever else the account
 * carries (name, role) comes back, typed, from `authenticate` and the sign-ins.
 */
export interface AccountDirectory<Account extends AccountRef = AccountRef> {
  findByEmail(email: string): Promise<Account | null>;
  findById(id: string): Promise<Account | null>;
  /** Raises `epoch` by one. Must be committed when the promise resolves. */
  bumpEpoch(id: string): Promise<void>;
}

/** Where the application keeps password hashes (never passwords). Looked up by e-mail so that an unknown address does the same work. */
export interface PasswordStorage {
  findByEmail(email: string): Promise<string | null>;
  save(accountId: string, hash: string): Promise<void>;
}

export interface PasswordHasher {
  hash(password: string): Promise<string>;
  verify(password: string, hash: string): Promise<boolean>;
}

/** One code to hand to the person. Deliver it (queue it, mail it) and never log or store it in the clear. */
export interface CodeDelivery {
  email: string;
  code: string;
  purpose: CodePurpose;
  /** Stable id of this code: a good idempotency key for the message. */
  codeId: string;
  expiresAt: Date;
  validForMinutes: number;
}

export interface SessionRecord {
  id: string;
  accountId: string;
  /** Hash of the token (never the token). */
  tokenHash: string;
  /** The account epoch the sign-in was checked against. */
  epoch: number;
  createdAt: Date;
  lastSeenAt: Date;
  /** Sliding: moves forward while the session is used, never past `absoluteExpiresAt`. */
  expiresAt: Date;
  absoluteExpiresAt: Date;
  revokedAt: Date | null;
}

export interface CodeRecord {
  id: string;
  purpose: CodePurpose;
  /** Keyed hash of the address: no address is kept here. */
  emailKey: string;
  /** Hash of the token the asking browser holds: the code is redeemed and replaced only from that browser. */
  browserHash: string;
  /** Null when no active account has the address: the row exists so both cases do the same work. */
  accountId: string | null;
  /** The account's epoch when the code was asked: ending its sessions since then voids the code. */
  accountEpoch: number | null;
  /** Keyed hash of the code (never the code). */
  codeHash: string;
  attempts: number;
  createdAt: Date;
  expiresAt: Date;
  usedAt: Date | null;
}

export type AttemptAction =
  | "sign-in-code"
  | "password-reset-code"
  | "password"
  | "second-step"
  | "code-guess"
  | "password-guess"
  | "code-mail";

/** What a limit counts for one request. All three are keyed hashes. */
export interface AttemptKeys {
  action: AttemptAction;
  emailKey: string;
  networkKey: string;
  siteKey: string;
}

/** What bounds a new request, counting the accepted ones made since `since`. */
export interface AttemptQuota {
  since: Date;
  /** A site counts as having asked for the address when it has an accepted request for it since then. */
  repeatSince: Date;
  /** For one address from one network. */
  maxPerEmailFromNetwork: number;
  /** From one network, whatever the address. */
  maxPerNetwork: number;
  /** From one site (a wider block the same customer controls), whatever the address. */
  maxPerSite: number;
  /**
   * For one address from everybody, for a site that already asked for it. Past it only a site that had not asked is served, so
   * that one sender or a few cannot lock the owner of the address out.
   */
  maxPerEmailForRepeats: number;
  /** For one address from everybody, no exception. */
  maxPerEmail: number;
}

/**
 * Persistence of codes, request counters and sessions. Every method that decides a race is atomic in the store, so that two
 * processes sharing one database cannot both win. Every time comes from the caller. `memory.ts` and `postgres.ts` implement it and
 * `runAuthConformance` (`/testing`) is the suite any implementation must pass.
 */
export interface AuthStore {
  /**
   * Counts the request and answers true when the quota allows it (see `isWithinQuota`); otherwise records nothing and answers
   * false. Requests arriving together, from any process, cannot exceed a quota.
   */
  takeAttempt(attempt: AttemptKeys & { at: Date }, quota: AttemptQuota): Promise<boolean>;
  /**
   * Stops counting the earlier requests against the address: those from one network, or from all. Their network and site keep
   * counting them, so a success never gives anyone more room to try.
   */
  forgetAttempts(filter: {
    action: AttemptAction;
    emailKey: string;
    networkKey?: string;
  }): Promise<void>;

  /** Retires the earlier unused codes of the same purpose, address and browser (never another's) and stores this one. */
  replaceCode(record: CodeRecord): Promise<void>;
  /** The newest code of the purpose and address asked by that browser that is unused and not expired. */
  findLiveCode(
    query: Pick<CodeRecord, "purpose" | "emailKey" | "browserHash">,
    now: Date,
  ): Promise<CodeRecord | null>;
  /**
   * Counts one try against a live code and answers its number, from 1, so that only one caller is the first. Null when the
   * code is not live or already used up its tries.
   */
  registerCodeAttempt(id: string, maxAttempts: number, now: Date): Promise<number | null>;
  /** Spends the code. True for exactly one caller. */
  consumeCode(id: string, now: Date): Promise<boolean>;

  /**
   * Takes the account's lease until `until`. True when nobody holds it, or the holder's time ran out at `now`. It makes
   * "check the session, save the password, end the sessions" one step across processes without holding a connection, so the
   * application's own queries may share the pool.
   */
  lockAccount(lock: {
    accountId: string;
    holder: string;
    now: Date;
    until: Date;
  }): Promise<boolean>;
  /** Releases the lease, only when `holder` has it. */
  unlockAccount(accountId: string, holder: string): Promise<void>;
  /** Marks the account's unused codes as used: whoever is redeeming one can no longer spend it. */
  voidCodes(accountId: string, now: Date): Promise<void>;

  /**
   * Stores the session and, in the same step, revokes the account's least recently used live ones so that no more than
   * `maxLive` remain. The new one is always kept.
   */
  insertSession(record: SessionRecord, maxLive: number): Promise<void>;
  findSession(tokenHash: string): Promise<SessionRecord | null>;
  /** Does nothing to a revoked session. */
  touchSession(id: string, lastSeenAt: Date, expiresAt: Date): Promise<void>;
  revokeSession(id: string, now: Date): Promise<void>;
  /** Revokes every live session of the account. Returns how many there were. */
  revokeSessions(accountId: string, now: Date): Promise<number>;

  /** Removes what is dead for good: codes and sessions that ended before `dead`, attempts older than `attempts`. */
  purge(before: { dead: Date; attempts: Date }): Promise<void>;
}

// Invitations: a person is invited, holds a link with a secret token, and the application turns it into an account and a session.
// The kit keeps the part that is the same everywhere: the token (stored only as a hash), its life, spending it exactly once and
// retiring what an invitation replaces. Who may invite, what the account carries (role, access) and the mail stay yours.
import { generateToken, hashToken, TOKEN_PATTERN } from "./crypto.ts";
import { AuthDeclarationError } from "./errors.ts";

const DAY_MS = 86_400_000;

export interface InvitationRecord {
  id: string;
  /** The account the invitation is for: the same id `AccountRef` carries. */
  accountId: string;
  tokenHash: string;
  expiresAt: Date;
  /** Set once, by the one caller that spends it. */
  acceptedAt: Date | null;
  /** Set when it was replaced by a newer one or the account was shut out. */
  retiredAt: Date | null;
  createdBy: string;
  createdAt: Date;
}

/** Persistence of invitations. `memory` and `postgres` implement it; `runInvitationConformance` proves a store of your own. */
export interface InvitationStore {
  insert(record: InvitationRecord): Promise<void>;
  /** Retires every pending invitation of the account. */
  retireFor(accountId: string, at: Date): Promise<void>;
  /**
   * Retires every pending invitation of the record's account and inserts the record, as one change that waits for any other of the
   * same account: of invitations issued at the same moment only the last one opens. Without it `issue` calls `retireFor` and then
   * `insert`, and two at the same moment may both open.
   */
  replaceFor?(record: InvitationRecord, at: Date): Promise<void>;
  findByTokenHash(tokenHash: string): Promise<InvitationRecord | null>;
  /** True for exactly one caller, and only while the invitation is neither spent, retired nor expired. Atomic. */
  spend(id: string, at: Date): Promise<boolean>;
  /** Removes the invitations that expired before `before`. */
  purge(before: Date): Promise<void>;
}

export interface InvitationsDeclaration {
  store: InvitationStore;
  /** How long a new invitation counts. Default 7 days. */
  validityMs?: number;
  /** How long an expired invitation is kept before `purge` removes it. Default 30 days. */
  retainMs?: number;
  /** Tests only: the clock. */
  now?: () => Date;
}

export interface IssuedInvitation {
  id: string;
  /** Goes into the link, once. The store has only its hash. */
  token: string;
  expiresAt: Date;
}

/** An invitation that can still be spent. */
export interface UsableInvitation {
  id: string;
  accountId: string;
  expiresAt: Date;
}

export interface Invitations {
  /** Issues a new invitation for the account and retires the pending ones it replaces. */
  issue(input: { accountId: string; createdBy: string }): Promise<IssuedInvitation>;
  /** The invitation a token opens, or null when it is unknown, spent, retired or expired (the same answer for each). */
  find(token: string | null | undefined): Promise<UsableInvitation | null>;
  /**
   * Spends the invitation: true for exactly one caller. Do it before you activate the account, and refuse the visitor when it
   * answers false.
   */
  spend(id: string): Promise<boolean>;
  /** Retires the pending invitations of the account (call it when you disable the account). */
  retire(accountId: string): Promise<void>;
  /** Removes what expired longer ago than `retainMs`. Call it from a job now and then. */
  purge(): Promise<void>;
}

function duration(where: string, value: number | undefined, fallback: number): number {
  const chosen = value ?? fallback;
  if (!Number.isInteger(chosen) || chosen < 1 || chosen > 3_650 * DAY_MS)
    throw new AuthDeclarationError(
      `${where} must be a whole number of milliseconds from 1 to ${3_650 * DAY_MS}, got ${chosen}.`,
    );
  return chosen;
}

/** Declares how invitations live. A wrong declaration fails now, with the fix in the message. */
export function defineInvitations(declaration: InvitationsDeclaration): Invitations {
  const validityMs = duration("validityMs", declaration.validityMs, 7 * DAY_MS);
  const retainMs = duration("retainMs", declaration.retainMs, 30 * DAY_MS);
  const { store } = declaration;
  const now = declaration.now ?? (() => new Date());

  return {
    async issue({ accountId, createdBy }) {
      const at = now();
      const token = generateToken();
      const id = crypto.randomUUID();
      const expiresAt = new Date(at.getTime() + validityMs);
      const record: InvitationRecord = {
        id,
        accountId,
        tokenHash: hashToken(token),
        expiresAt,
        acceptedAt: null,
        retiredAt: null,
        createdBy,
        createdAt: at,
      };
      if (store.replaceFor) await store.replaceFor(record, at);
      else {
        await store.retireFor(accountId, at);
        await store.insert(record);
      }
      return { id, token, expiresAt };
    },

    async find(token) {
      if (typeof token !== "string" || !TOKEN_PATTERN.test(token)) return null;
      const record = await store.findByTokenHash(hashToken(token));
      if (!record || record.acceptedAt || record.retiredAt || record.expiresAt <= now())
        return null;
      return { id: record.id, accountId: record.accountId, expiresAt: record.expiresAt };
    },

    spend: (id) => store.spend(id, now()),

    retire: (accountId) => store.retireFor(accountId, now()),

    purge: () => store.purge(new Date(now().getTime() - retainMs)),
  };
}

/** The in-memory store: tests and local development. */
export function createMemoryInvitationStore(): InvitationStore {
  const records = new Map<string, InvitationRecord>();
  const retire = (accountId: string, at: Date) => {
    for (const record of records.values())
      if (record.accountId === accountId && !record.acceptedAt && !record.retiredAt)
        record.retiredAt = at;
  };
  return {
    async insert(record) {
      records.set(record.id, { ...record });
    },
    async retireFor(accountId, at) {
      retire(accountId, at);
    },
    async replaceFor(record, at) {
      retire(record.accountId, at);
      records.set(record.id, { ...record });
    },
    async findByTokenHash(tokenHash) {
      for (const record of records.values())
        if (record.tokenHash === tokenHash) return { ...record };
      return null;
    },
    async spend(id, at) {
      const record = records.get(id);
      if (!record || record.acceptedAt || record.retiredAt || record.expiresAt <= at) return false;
      record.acceptedAt = at;
      return true;
    },
    async purge(before) {
      for (const [id, record] of records) if (record.expiresAt < before) records.delete(id);
    },
  };
}

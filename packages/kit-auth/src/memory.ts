// The fakes: an in-memory store with the same semantics as Postgres, an account directory and a delivery that keeps what it got.
// Every critical section runs without an `await` between its check and its write, which is what makes it atomic in one process.
import { createHash } from "node:crypto";
import { isWithinQuota } from "./limits.ts";
import type { CodePurpose } from "./protocol.ts";
import type {
  AccountDirectory,
  AccountRef,
  AttemptKeys,
  AuthStore,
  CodeDelivery,
  CodeRecord,
  PasswordHasher,
  PasswordStorage,
  SessionRecord,
} from "./types.ts";
import { FAKE } from "./fakes.ts";

export function createMemoryAuthStore(): AuthStore {
  let attempts: (AttemptKeys & { at: Date; isForgiven: boolean })[] = [];
  const codes = new Map<string, CodeRecord>();
  const sessions = new Map<string, SessionRecord>();
  const leases = new Map<string, { holder: string; until: Date }>();

  return {
    async takeAttempt(attempt, quota) {
      const ofAction = attempts.filter((item) => item.action === attempt.action);
      const recent = ofAction.filter((item) => item.at >= quota.since);
      const byEmail = recent.filter(
        (item) => !item.isForgiven && item.emailKey === attempt.emailKey,
      );
      const isAccepted = isWithinQuota(
        {
          byEmail: byEmail.length,
          byEmailFromNetwork: byEmail.filter((item) => item.networkKey === attempt.networkKey)
            .length,
          byEmailFromSite: ofAction.filter(
            (item) =>
              item.at >= quota.repeatSince &&
              !item.isForgiven &&
              item.emailKey === attempt.emailKey &&
              item.siteKey === attempt.siteKey,
          ).length,
          byNetwork: recent.filter((item) => item.networkKey === attempt.networkKey).length,
          bySite: recent.filter((item) => item.siteKey === attempt.siteKey).length,
        },
        quota,
      );
      if (isAccepted) attempts.push({ ...attempt, isForgiven: false });
      return isAccepted;
    },
    async forgetAttempts(filter) {
      for (const item of attempts)
        if (
          item.action === filter.action &&
          item.emailKey === filter.emailKey &&
          (filter.networkKey === undefined || item.networkKey === filter.networkKey)
        )
          item.isForgiven = true;
    },

    async replaceCode(record) {
      for (const code of codes.values())
        if (
          code.purpose === record.purpose &&
          code.emailKey === record.emailKey &&
          code.browserHash === record.browserHash &&
          !code.usedAt
        )
          code.usedAt = record.createdAt;
      codes.set(record.id, { ...record });
    },
    async findLiveCode(query, now) {
      const live = [...codes.values()]
        .filter(
          (code) =>
            code.purpose === query.purpose &&
            code.emailKey === query.emailKey &&
            code.browserHash === query.browserHash &&
            !code.usedAt &&
            code.expiresAt > now,
        )
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
      return live[0] ? { ...live[0] } : null;
    },
    async registerCodeAttempt(id, maxAttempts, now) {
      const code = codes.get(id);
      if (!code || code.usedAt || code.expiresAt <= now || code.attempts >= maxAttempts)
        return null;
      code.attempts += 1;
      return code.attempts;
    },
    async consumeCode(id, now) {
      const code = codes.get(id);
      if (!code || code.usedAt) return false;
      code.usedAt = now;
      return true;
    },

    async voidCodes(accountId, now) {
      for (const code of codes.values()) if (code.accountId === accountId) code.usedAt ??= now;
    },

    async lockAccount({ accountId, holder, now, until }) {
      const lease = leases.get(accountId);
      if (lease && lease.until > now) return false;
      leases.set(accountId, { holder, until });
      return true;
    },
    async unlockAccount(accountId, holder) {
      if (leases.get(accountId)?.holder === holder) leases.delete(accountId);
    },

    async insertSession(record, maxLive) {
      sessions.set(record.id, { ...record });
      const others = [...sessions.values()]
        .filter(
          (session) =>
            session.accountId === record.accountId &&
            session.id !== record.id &&
            !session.revokedAt &&
            session.expiresAt > record.createdAt,
        )
        .sort((a, b) => b.lastSeenAt.getTime() - a.lastSeenAt.getTime());
      for (const extra of others.slice(maxLive - 1)) extra.revokedAt = record.createdAt;
    },
    async findSession(tokenHash) {
      for (const session of sessions.values())
        if (session.tokenHash === tokenHash) return { ...session };
      return null;
    },
    async touchSession(id, lastSeenAt, expiresAt) {
      const session = sessions.get(id);
      if (session && !session.revokedAt) {
        session.lastSeenAt = lastSeenAt;
        session.expiresAt = expiresAt;
      }
    },
    async revokeSession(id, now) {
      const session = sessions.get(id);
      if (session && !session.revokedAt) session.revokedAt = now;
    },
    async revokeSessions(accountId, now) {
      let revoked = 0;
      for (const session of sessions.values()) {
        if (session.accountId !== accountId || session.revokedAt || session.expiresAt <= now)
          continue;
        session.revokedAt = now;
        revoked += 1;
      }
      return revoked;
    },

    async purge(before) {
      attempts = attempts.filter((item) => item.at >= before.attempts);
      for (const [id, code] of codes) if (code.expiresAt < before.dead) codes.delete(id);
      for (const [id, session] of sessions)
        if (
          session.expiresAt < before.dead ||
          (session.revokedAt && session.revokedAt < before.dead)
        )
          sessions.delete(id);
    },
  };
}

export interface MemoryAccounts {
  accounts: AccountDirectory;
  passwords: PasswordStorage;
  add(email: string, options?: { active?: boolean; passwordHash?: string }): AccountRef;
  update(id: string, patch: { active?: boolean; email?: string }): void;
}

/** A fake account directory and password storage, for tests and local development. */
export function createMemoryAccounts(): MemoryAccounts {
  const byId = new Map<string, AccountRef>();
  const hashes = new Map<string, string>();
  const byEmail = (email: string): AccountRef | undefined =>
    [...byId.values()].find((account) => account.email === email);

  return {
    accounts: {
      async findByEmail(email) {
        const account = byEmail(email);
        return account ? { ...account } : null;
      },
      async findById(id) {
        const account = byId.get(id);
        return account ? { ...account } : null;
      },
      async bumpEpoch(id) {
        const account = byId.get(id);
        if (account) account.epoch += 1;
      },
    },
    passwords: {
      async findByEmail(email) {
        const account = byEmail(email);
        return (account && hashes.get(account.id)) ?? null;
      },
      async save(accountId, hash) {
        hashes.set(accountId, hash);
      },
    },
    add(email, options = {}) {
      const account: AccountRef = {
        id: crypto.randomUUID(),
        email: email.trim().toLowerCase(),
        active: options.active ?? true,
        epoch: 0,
      };
      byId.set(account.id, account);
      if (options.passwordHash !== undefined) hashes.set(account.id, options.passwordHash);
      return { ...account };
    },
    update(id, patch) {
      const account = byId.get(id);
      if (account) Object.assign(account, patch);
    },
  };
}

export interface FakeDelivery {
  deliver: (delivery: CodeDelivery) => Promise<void>;
  sent: CodeDelivery[];
  /** The newest code handed to the address. Throws when there is none. */
  codeFor(email: string, purpose?: CodePurpose): string;
}

export function createFakeDelivery(): FakeDelivery {
  const sent: CodeDelivery[] = [];
  return {
    sent,
    deliver: Object.assign(
      async (delivery: CodeDelivery) => {
        sent.push(delivery);
      },
      { [FAKE]: true },
    ),
    codeFor(email, purpose) {
      const found = sent.findLast(
        (item) => item.email === email && (!purpose || item.purpose === purpose),
      );
      if (!found) throw new Error(`no ${purpose ?? ""} code was delivered to ${email}`);
      return found.code;
    },
  };
}

export interface FakeHasher extends PasswordHasher {
  /** How many verifications ran: each sign-in attempt must cost exactly one. */
  verifications: number;
}

/** A fast, deterministic stand-in for argon2 in tests. Never use it outside them: it is unsalted and cheap to search. */
export function createFakeHasher(): FakeHasher {
  const digest = (password: string) =>
    `$fake$${createHash("sha256").update(password).digest("hex")}`;
  const hasher: FakeHasher = {
    verifications: 0,
    async hash(password) {
      return digest(password);
    },
    async verify(password, hash) {
      this.verifications += 1;
      if (!hash.startsWith("$fake$")) throw new Error("unsupported password hash");
      return hash === digest(password);
    },
  };
  return Object.assign(hasher, { [FAKE]: true });
}

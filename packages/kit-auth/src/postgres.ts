// The Postgres store. Tables: `sql/auth.sql` (shipped in the package, idempotent).
import type { SQL } from "bun";
import { isWithinQuota } from "./limits.ts";
import type { CodePurpose } from "./protocol.ts";
import type { AuthStore, CodeRecord, SessionRecord } from "./types.ts";

type Row = Record<string, unknown>;

const date = (value: unknown): Date => new Date(value as string);
const optionalDate = (value: unknown): Date | null => (value ? date(value) : null);

const toCode = (row: Row): CodeRecord => ({
  id: row.id as string,
  purpose: row.purpose as CodePurpose,
  emailKey: row.email_key as string,
  browserHash: row.browser_hash as string,
  accountId: (row.account_id as string | null) ?? null,
  accountEpoch: row.account_epoch === null ? null : Number(row.account_epoch),
  codeHash: row.code_hash as string,
  attempts: Number(row.attempts),
  createdAt: date(row.created_at),
  expiresAt: date(row.expires_at),
  usedAt: optionalDate(row.used_at),
});

const toSession = (row: Row): SessionRecord => ({
  id: row.id as string,
  accountId: row.account_id as string,
  tokenHash: row.token_hash as string,
  epoch: Number(row.epoch),
  createdAt: date(row.created_at),
  lastSeenAt: date(row.last_seen_at),
  expiresAt: date(row.expires_at),
  absoluteExpiresAt: date(row.absolute_expires_at),
  revokedAt: optionalDate(row.revoked_at),
});

/**
 * Serializes the writers that share `key` until the transaction ends. It has to be a statement of its own: under READ COMMITTED
 * only the statements that start after it see what the previous holder committed, which is what makes "count, then write" safe.
 */
const lockFor = (tx: SQL, key: string) =>
  tx`SELECT pg_advisory_xact_lock(hashtextextended(${`kit_auth:${key}`}, 0))`;

/**
 * Every write that can meet another runs under READ COMMITTED, stated, whatever the database default: under a stricter one two
 * writers of a row end in a serialization error instead of one finding nothing left to change.
 */
const readCommitted = <T>(sql: SQL, work: (tx: SQL) => Promise<T>): Promise<T> =>
  sql.begin("ISOLATION LEVEL READ COMMITTED", work) as Promise<T>;

/** The auth store on Postgres. Pass a `Bun.SQL` pool; closing it stays with the caller. */
export function createPostgresAuthStore(sql: SQL): AuthStore {
  return {
    async takeAttempt(attempt, quota) {
      return readCommitted(sql, async (tx) => {
        // Always the address before the site, so two requests can never wait for each other.
        await lockFor(tx, `email:${attempt.action}:${attempt.emailKey}`);
        await lockFor(tx, `site:${attempt.action}:${attempt.siteKey}`);
        const earliest = quota.repeatSince < quota.since ? quota.repeatSince : quota.since;
        // A network is inside its site, so these two conditions reach every row the counts need.
        const [row] = (await tx`SELECT
            count(*) FILTER (WHERE at >= ${quota.since} AND email_key = ${attempt.emailKey} AND NOT forgiven)::int AS by_email,
            count(*) FILTER (WHERE at >= ${quota.since} AND email_key = ${attempt.emailKey} AND NOT forgiven AND network_key = ${attempt.networkKey})::int AS by_email_from_network,
            count(*) FILTER (WHERE at >= ${quota.repeatSince} AND email_key = ${attempt.emailKey} AND NOT forgiven AND site_key = ${attempt.siteKey})::int AS by_email_from_site,
            count(*) FILTER (WHERE at >= ${quota.since} AND network_key = ${attempt.networkKey})::int AS by_network,
            count(*) FILTER (WHERE at >= ${quota.since} AND site_key = ${attempt.siteKey})::int AS by_site
          FROM kit_auth_attempts
          WHERE action = ${attempt.action} AND at >= ${earliest}
            AND (email_key = ${attempt.emailKey} OR site_key = ${attempt.siteKey})`) as Row[];
        const isAccepted = isWithinQuota(
          {
            byEmail: Number(row?.by_email),
            byEmailFromNetwork: Number(row?.by_email_from_network),
            byEmailFromSite: Number(row?.by_email_from_site),
            byNetwork: Number(row?.by_network),
            bySite: Number(row?.by_site),
          },
          quota,
        );
        if (isAccepted)
          await tx`INSERT INTO kit_auth_attempts (action, email_key, network_key, site_key, at)
            VALUES (${attempt.action}, ${attempt.emailKey}, ${attempt.networkKey}, ${attempt.siteKey}, ${attempt.at})`;
        return isAccepted;
      });
    },
    async forgetAttempts(filter) {
      const network = filter.networkKey ?? null;
      await readCommitted(
        sql,
        (tx) => tx`UPDATE kit_auth_attempts SET forgiven = true
          WHERE email_key = ${filter.emailKey} AND action = ${filter.action} AND NOT forgiven
            AND (${network}::text IS NULL OR network_key = ${network})`,
      );
    },

    async replaceCode(record) {
      await readCommitted(sql, async (tx) => {
        await lockFor(tx, `code:${record.purpose}:${record.emailKey}:${record.browserHash}`);
        await tx`UPDATE kit_auth_codes SET used_at = ${record.createdAt}
          WHERE email_key = ${record.emailKey} AND browser_hash = ${record.browserHash}
            AND purpose = ${record.purpose} AND used_at IS NULL`;
        await tx`INSERT INTO kit_auth_codes (id, purpose, email_key, browser_hash, account_id, account_epoch, code_hash, attempts, created_at, expires_at, used_at)
          VALUES (${record.id}, ${record.purpose}, ${record.emailKey}, ${record.browserHash}, ${record.accountId}, ${record.accountEpoch},
            ${record.codeHash}, ${record.attempts}, ${record.createdAt}, ${record.expiresAt}, ${record.usedAt})`;
      });
    },
    async findLiveCode(query, now) {
      const rows = (await sql`SELECT * FROM kit_auth_codes
        WHERE email_key = ${query.emailKey} AND browser_hash = ${query.browserHash} AND purpose = ${query.purpose}
          AND used_at IS NULL AND expires_at > ${now}
        ORDER BY created_at DESC LIMIT 1`) as Row[];
      return rows[0] ? toCode(rows[0]) : null;
    },
    async registerCodeAttempt(id, maxAttempts, now) {
      const rows = await readCommitted<Row[]>(
        sql,
        (tx) => tx`UPDATE kit_auth_codes SET attempts = attempts + 1
          WHERE id = ${id} AND used_at IS NULL AND expires_at > ${now} AND attempts < ${maxAttempts}
          RETURNING attempts`,
      );
      return rows[0] ? Number(rows[0].attempts) : null;
    },
    async consumeCode(id, now) {
      const rows = await readCommitted<Row[]>(
        sql,
        (tx) => tx`UPDATE kit_auth_codes SET used_at = ${now}
          WHERE id = ${id} AND used_at IS NULL RETURNING id`,
      );
      return rows.length > 0;
    },

    async voidCodes(accountId, now) {
      await readCommitted(
        sql,
        (tx) => tx`UPDATE kit_auth_codes SET used_at = ${now}
          WHERE account_id = ${accountId} AND used_at IS NULL`,
      );
    },

    async lockAccount({ accountId, holder, now, until }) {
      const rows = await readCommitted<Row[]>(
        sql,
        (tx) => tx`INSERT INTO kit_auth_locks (account_id, holder, expires_at)
          VALUES (${accountId}, ${holder}, ${until})
          ON CONFLICT (account_id) DO UPDATE SET holder = excluded.holder, expires_at = excluded.expires_at
          WHERE kit_auth_locks.expires_at <= ${now}
          RETURNING account_id`,
      );
      return rows.length > 0;
    },
    async unlockAccount(accountId, holder) {
      await readCommitted(
        sql,
        (tx) =>
          tx`DELETE FROM kit_auth_locks WHERE account_id = ${accountId} AND holder = ${holder}`,
      );
    },

    async insertSession(record, maxLive) {
      await readCommitted(sql, async (tx) => {
        await lockFor(tx, `session:${record.accountId}`);
        await tx`INSERT INTO kit_auth_sessions (id, account_id, token_hash, epoch, created_at, last_seen_at, expires_at, absolute_expires_at, revoked_at)
          VALUES (${record.id}, ${record.accountId}, ${record.tokenHash}, ${record.epoch}, ${record.createdAt},
            ${record.lastSeenAt}, ${record.expiresAt}, ${record.absoluteExpiresAt}, ${record.revokedAt})`;
        await tx`UPDATE kit_auth_sessions SET revoked_at = ${record.createdAt} WHERE id IN (
          SELECT id FROM kit_auth_sessions
          WHERE account_id = ${record.accountId} AND id <> ${record.id} AND revoked_at IS NULL
            AND expires_at > ${record.createdAt}
          ORDER BY last_seen_at DESC OFFSET ${maxLive - 1})`;
      });
    },
    async findSession(tokenHash) {
      const rows =
        (await sql`SELECT * FROM kit_auth_sessions WHERE token_hash = ${tokenHash}`) as Row[];
      return rows[0] ? toSession(rows[0]) : null;
    },
    async touchSession(id, lastSeenAt, expiresAt) {
      await readCommitted(
        sql,
        (
          tx,
        ) => tx`UPDATE kit_auth_sessions SET last_seen_at = ${lastSeenAt}, expires_at = ${expiresAt}
          WHERE id = ${id} AND revoked_at IS NULL`,
      );
    },
    async revokeSession(id, now) {
      await readCommitted(
        sql,
        (tx) =>
          tx`UPDATE kit_auth_sessions SET revoked_at = ${now} WHERE id = ${id} AND revoked_at IS NULL`,
      );
    },
    async revokeSessions(accountId, now) {
      const rows = await readCommitted<Row[]>(
        sql,
        (tx) => tx`UPDATE kit_auth_sessions SET revoked_at = ${now}
          WHERE account_id = ${accountId} AND revoked_at IS NULL AND expires_at > ${now} RETURNING id`,
      );
      return rows.length;
    },

    async purge(before) {
      await readCommitted(sql, async (tx) => {
        await tx`DELETE FROM kit_auth_attempts WHERE at < ${before.attempts}`;
        await tx`DELETE FROM kit_auth_locks WHERE expires_at < ${before.dead}`;
        await tx`DELETE FROM kit_auth_codes WHERE expires_at < ${before.dead}`;
        await tx`DELETE FROM kit_auth_sessions WHERE expires_at < ${before.dead} OR revoked_at < ${before.dead}`;
      });
    },
  };
}

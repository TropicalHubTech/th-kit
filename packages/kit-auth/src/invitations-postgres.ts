// The Postgres invitation store. Table: `kit_auth_invitations` in `sql/auth.sql` (shipped in the package, idempotent).
import type { SQL } from "bun";
import type { InvitationRecord, InvitationStore } from "./invitations.ts";

type Row = Record<string, unknown>;

const optionalDate = (value: unknown): Date | null => (value ? new Date(value as string) : null);

const toRecord = (row: Row): InvitationRecord => ({
  id: row.id as string,
  accountId: row.account_id as string,
  tokenHash: row.token_hash as string,
  expiresAt: new Date(row.expires_at as string),
  acceptedAt: optionalDate(row.accepted_at),
  retiredAt: optionalDate(row.retired_at),
  createdBy: row.created_by as string,
  createdAt: new Date(row.created_at as string),
});

/** The invitation store on Postgres. */
export function createPostgresInvitationStore(sql: SQL): InvitationStore {
  const insert = async (db: SQL, record: InvitationRecord): Promise<void> => {
    await db`INSERT INTO kit_auth_invitations (id, account_id, token_hash, expires_at, accepted_at, retired_at, created_by, created_at)
      VALUES (${record.id}, ${record.accountId}, ${record.tokenHash}, ${record.expiresAt}, ${record.acceptedAt},
        ${record.retiredAt}, ${record.createdBy}, ${record.createdAt})`;
  };
  const retireFor = async (db: SQL, accountId: string, at: Date): Promise<void> => {
    await db`UPDATE kit_auth_invitations SET retired_at = ${at}
      WHERE account_id = ${accountId} AND accepted_at IS NULL AND retired_at IS NULL`;
  };
  return {
    insert: (record) => insert(sql, record),
    retireFor: (accountId, at) => retireFor(sql, accountId, at),
    async replaceFor(record, at) {
      // Under READ COMMITTED the statement after the lock sees the invitation the previous holder committed.
      await sql.begin("ISOLATION LEVEL READ COMMITTED", async (tx) => {
        await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`kit_auth_invitations ${record.accountId}`}, 0))`;
        await retireFor(tx, record.accountId, at);
        await insert(tx, record);
      });
    },
    async findByTokenHash(tokenHash) {
      const rows = await sql`SELECT * FROM kit_auth_invitations WHERE token_hash = ${tokenHash}`;
      return rows[0] ? toRecord(rows[0] as Row) : null;
    },
    async spend(id, at) {
      const rows = await sql`UPDATE kit_auth_invitations SET accepted_at = ${at}
        WHERE id = ${id} AND accepted_at IS NULL AND retired_at IS NULL AND expires_at > ${at} RETURNING id`;
      return rows.length > 0;
    },
    async purge(before) {
      await sql`DELETE FROM kit_auth_invitations WHERE expires_at < ${before}`;
    },
  };
}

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
  return {
    async insert(record) {
      await sql`INSERT INTO kit_auth_invitations (id, account_id, token_hash, expires_at, accepted_at, retired_at, created_by, created_at)
        VALUES (${record.id}, ${record.accountId}, ${record.tokenHash}, ${record.expiresAt}, ${record.acceptedAt},
          ${record.retiredAt}, ${record.createdBy}, ${record.createdAt})`;
    },
    async retireFor(accountId, at) {
      await sql`UPDATE kit_auth_invitations SET retired_at = ${at}
        WHERE account_id = ${accountId} AND accepted_at IS NULL AND retired_at IS NULL`;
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

// The Postgres store of SAML sign-ins under way. Table: `kit_auth_saml_requests` in `sql/auth.sql` (idempotent).
import type { SQL } from "bun";
import type { SamlRequestRecord, SamlRequestStore } from "./saml-store.ts";

type Row = Record<string, unknown>;

const toRecord = (row: Row): SamlRequestRecord => ({
  id: row.id as string,
  browserHash: row.browser_hash as string,
  returnTo: row.return_to as string,
  createdAt: new Date(row.created_at as string),
  expiresAt: new Date(row.expires_at as string),
  spentAt: row.spent_at ? new Date(row.spent_at as string) : null,
});

/** The store of sign-ins under way on Postgres. */
export function createPostgresSamlStore(sql: SQL): SamlRequestStore {
  return {
    async insert(record) {
      await sql`INSERT INTO kit_auth_saml_requests (id, browser_hash, return_to, created_at, expires_at, spent_at)
        VALUES (${record.id}, ${record.browserHash}, ${record.returnTo}, ${record.createdAt}, ${record.expiresAt}, ${record.spentAt})`;
    },
    async find(id) {
      const rows = await sql`SELECT * FROM kit_auth_saml_requests WHERE id = ${id}`;
      return rows[0] ? toRecord(rows[0] as Row) : null;
    },
    async spend(id, at) {
      const rows = await sql`UPDATE kit_auth_saml_requests SET spent_at = ${at}
        WHERE id = ${id} AND spent_at IS NULL AND expires_at > ${at} RETURNING id`;
      return rows.length > 0;
    },
    async purge(before) {
      await sql`DELETE FROM kit_auth_saml_requests WHERE expires_at < ${before}`;
    },
  };
}

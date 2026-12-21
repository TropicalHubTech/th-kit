// The Postgres OAuth store. Tables: `kit_auth_oauth_*` in `sql/auth.sql` (shipped in the package, idempotent).
import type { SQL } from "bun";
import type {
  OAuthClientRecord,
  OAuthCodeRecord,
  OAuthGrantRecord,
  OAuthStore,
  OAuthTokenRecord,
} from "./oauth-store.ts";

type Row = Record<string, unknown>;

const optionalDate = (value: unknown): Date | null => (value ? new Date(value as string) : null);
/** `jsonb` arrives parsed from some drivers and as text from others. */
const list = (value: unknown): string[] =>
  (typeof value === "string" ? JSON.parse(value) : value) as string[];
const json = (value: readonly string[]): string => JSON.stringify(value);

const toClient = (row: Row): OAuthClientRecord => ({
  id: row.id as string,
  kind: row.kind as OAuthClientRecord["kind"],
  name: row.name as string,
  uri: (row.uri as string | null) ?? null,
  logoUri: (row.logo_uri as string | null) ?? null,
  redirectUris: list(row.redirect_uris),
  createdAt: new Date(row.created_at as string),
  expiresAt: optionalDate(row.expires_at),
  network: (row.network as string | null) ?? null,
});

const toGrant = (row: Row): OAuthGrantRecord => ({
  id: row.id as string,
  version: row.version as number,
  subject: row.subject as string,
  clientId: row.client_id as string,
  scopes: list(row.scopes),
  resource: row.resource as string,
  createdAt: new Date(row.created_at as string),
  lastUsedAt: optionalDate(row.last_used_at),
  revokedAt: optionalDate(row.revoked_at),
  expiresAt: new Date(row.expires_at as string),
});

/** In the place of the grant of a code that was presented again before its grant was written: no grant may be tied to it. */
const REPLAYED = "replayed";

const toCode = (row: Row): OAuthCodeRecord => ({
  hash: row.hash as string,
  clientId: row.client_id as string,
  subject: row.subject as string,
  redirectUri: row.redirect_uri as string,
  scopes: list(row.scopes),
  resource: row.resource as string,
  challenge: row.challenge as string,
  expiresAt: new Date(row.expires_at as string),
  usedAt: optionalDate(row.used_at),
  grantId: row.grant_id === REPLAYED ? null : ((row.grant_id as string | null) ?? null),
});

const toToken = (row: Row): OAuthTokenRecord => ({
  hash: row.hash as string,
  kind: row.kind as OAuthTokenRecord["kind"],
  grantId: row.grant_id as string,
  expiresAt: new Date(row.expires_at as string),
  usedAt: optionalDate(row.used_at),
});

const insertToken = (tx: SQL, token: OAuthTokenRecord) =>
  tx`INSERT INTO kit_auth_oauth_tokens (hash, kind, grant_id, expires_at, used_at)
    VALUES (${token.hash}, ${token.kind}, ${token.grantId}, ${token.expiresAt}, ${token.usedAt})`;

/** The OAuth store on Postgres. */
export function createPostgresOAuthStore(sql: SQL): OAuthStore {
  async function end(tx: SQL, rows: Row[]): Promise<OAuthGrantRecord[]> {
    for (const row of rows)
      await tx`DELETE FROM kit_auth_oauth_tokens WHERE grant_id = ${row.id as string}`;
    return rows.map(toGrant);
  }

  /**
   * Removes the clients `pick` locks, those a grant came to use excepted. Two statements under READ COMMITTED: a lock alone does
   * not make a waiting DELETE look again, so what was committed while picking is only seen by the second. A client somebody is
   * allowing right now is locked and left for the next time.
   */
  const removeUnused = (pick: (tx: SQL) => Promise<Row[]>): Promise<number> =>
    sql.begin("ISOLATION LEVEL READ COMMITTED", async (tx) => {
      const ids = (await pick(tx)).map((row) => row.id as string);
      if (ids.length === 0) return 0;
      const gone =
        await tx`DELETE FROM kit_auth_oauth_clients c WHERE c.id IN (SELECT jsonb_array_elements_text(${json(ids)}::text::jsonb))
        AND NOT EXISTS (SELECT 1 FROM kit_auth_oauth_grants g WHERE g.client_id = c.id) RETURNING c.id`;
      return gone.length;
    }) as Promise<number>;

  return {
    async saveClient(client) {
      await sql`INSERT INTO kit_auth_oauth_clients (id, kind, name, uri, logo_uri, redirect_uris, created_at, expires_at, network)
        VALUES (${client.id}, ${client.kind}, ${client.name}, ${client.uri}, ${client.logoUri},
          ${json(client.redirectUris)}::jsonb, ${client.createdAt}, ${client.expiresAt}, ${client.network ?? null})
        ON CONFLICT (id) DO UPDATE SET kind = EXCLUDED.kind, name = EXCLUDED.name, uri = EXCLUDED.uri,
          logo_uri = EXCLUDED.logo_uri, redirect_uris = EXCLUDED.redirect_uris, created_at = EXCLUDED.created_at,
          expires_at = EXCLUDED.expires_at, network = EXCLUDED.network`;
    },
    async findClient(id) {
      const rows = await sql`SELECT * FROM kit_auth_oauth_clients WHERE id = ${id}`;
      return rows[0] ? toClient(rows[0] as Row) : null;
    },
    async countUnusedRegisteredClients(network) {
      const [row] = (await sql`SELECT count(*)::int AS total FROM kit_auth_oauth_clients c
        WHERE c.kind = 'registered' AND (${network ?? null}::text IS NULL OR c.network = ${network ?? null})
          AND NOT EXISTS (SELECT 1 FROM kit_auth_oauth_grants g WHERE g.client_id = c.id)`) as Row[];
      return row?.total as number;
    },
    async evictUnusedRegisteredClients(olderThan, count, network) {
      return removeUnused(
        (tx) => tx`SELECT c.id FROM kit_auth_oauth_clients c
          WHERE c.kind = 'registered' AND c.created_at < ${olderThan}
            AND (${network ?? null}::text IS NULL OR c.network = ${network ?? null})
            AND NOT EXISTS (SELECT 1 FROM kit_auth_oauth_grants g WHERE g.client_id = c.id)
          ORDER BY c.created_at ASC LIMIT ${Math.max(0, count)} FOR UPDATE SKIP LOCKED`,
      );
    },
    async claimTicket(id, expiresAt) {
      const claimed =
        await sql`INSERT INTO kit_auth_oauth_tickets (id, expires_at) VALUES (${id}, ${expiresAt})
        ON CONFLICT (id) DO NOTHING RETURNING id`;
      return claimed.length === 1;
    },
    async insertCode(code) {
      await sql`INSERT INTO kit_auth_oauth_codes (hash, client_id, subject, redirect_uri, scopes, resource, challenge, expires_at, used_at, grant_id)
        VALUES (${code.hash}, ${code.clientId}, ${code.subject}, ${code.redirectUri}, ${json(code.scopes)}::jsonb, ${code.resource},
          ${code.challenge}, ${code.expiresAt}, ${code.usedAt}, ${code.grantId})`;
    },
    async takeCode(hash, at) {
      const taken = await sql`UPDATE kit_auth_oauth_codes SET used_at = ${at}
        WHERE hash = ${hash} AND used_at IS NULL RETURNING *`;
      if (taken[0]) return { code: toCode(taken[0] as Row), reused: false };
      // Waits for a grant being written for the code, and marks a code that has none yet so that none is.
      const rows =
        await sql`UPDATE kit_auth_oauth_codes SET grant_id = COALESCE(grant_id, ${REPLAYED})
        WHERE hash = ${hash} RETURNING *`;
      return rows[0] ? { code: toCode(rows[0] as Row), reused: true } : null;
    },
    async createGrant(grant, tokens, codeHash) {
      return sql.begin("ISOLATION LEVEL READ COMMITTED", async (tx) => {
        // Held while the grant is written: a purge cannot take the app away in between.
        const app =
          await tx`SELECT 1 FROM kit_auth_oauth_clients WHERE id = ${grant.clientId} FOR SHARE`;
        if (app.length === 0) return false;
        const [code] =
          (await tx`SELECT grant_id FROM kit_auth_oauth_codes WHERE hash = ${codeHash} FOR UPDATE`) as Row[];
        if (code?.grant_id === REPLAYED) return false;
        await tx`INSERT INTO kit_auth_oauth_grants (id, version, subject, client_id, scopes, resource, created_at, last_used_at, revoked_at, expires_at)
          VALUES (${grant.id}, ${grant.version}, ${grant.subject}, ${grant.clientId}, ${json(grant.scopes)}::jsonb, ${grant.resource},
            ${grant.createdAt}, ${grant.lastUsedAt}, ${grant.revokedAt}, ${grant.expiresAt})`;
        for (const token of tokens) await insertToken(tx, token);
        await tx`UPDATE kit_auth_oauth_codes SET grant_id = ${grant.id} WHERE hash = ${codeHash}`;
        return true;
      });
    },
    async findToken(hash) {
      const rows = (await sql`SELECT t.hash, t.kind, t.grant_id, t.expires_at, t.used_at,
          g.id AS g_id, g.version, g.subject, g.client_id, g.scopes, g.resource, g.created_at, g.last_used_at, g.revoked_at,
          g.expires_at AS g_expires_at
        FROM kit_auth_oauth_tokens t JOIN kit_auth_oauth_grants g ON g.id = t.grant_id WHERE t.hash = ${hash}`) as Row[];
      const row = rows[0];
      if (!row) return null;
      return {
        token: toToken(row),
        grant: toGrant({ ...row, id: row.g_id, expires_at: row.g_expires_at }),
      };
    },
    async rotateRefresh(hash, at, build) {
      return sql.begin(async (tx) => {
        const spent = await tx`UPDATE kit_auth_oauth_tokens t SET used_at = ${at}
          FROM kit_auth_oauth_grants g
          WHERE t.hash = ${hash} AND t.kind = 'refresh' AND t.used_at IS NULL AND t.expires_at > ${at}
            AND g.id = t.grant_id AND g.revoked_at IS NULL AND g.expires_at > ${at}
          RETURNING t.grant_id`;
        if (!spent[0]) {
          const rows =
            await tx`SELECT grant_id, used_at FROM kit_auth_oauth_tokens WHERE hash = ${hash} AND kind = 'refresh'`;
          const known = rows[0] as Row | undefined;
          return known?.used_at
            ? ({ status: "reused", grantId: known.grant_id as string } as const)
            : ({ status: "unknown" } as const);
        }
        const [row] =
          (await tx`SELECT * FROM kit_auth_oauth_grants WHERE id = ${(spent[0] as Row).grant_id as string}`) as Row[];
        const grant = toGrant(row as Row);
        for (const token of build(grant)) await insertToken(tx, token);
        return { status: "rotated", grant } as const;
      });
    },
    async touchGrant(id, at) {
      const rows =
        await sql`UPDATE kit_auth_oauth_grants SET last_used_at = ${at}, version = version + 1
        WHERE id = ${id} RETURNING *`;
      return rows[0] ? toGrant(rows[0] as Row) : null;
    },
    async findGrant(id) {
      const rows = await sql`SELECT * FROM kit_auth_oauth_grants WHERE id = ${id}`;
      return rows[0] ? toGrant(rows[0] as Row) : null;
    },
    async listGrants(subject, at) {
      const rows = await sql`SELECT * FROM kit_auth_oauth_grants
        WHERE subject = ${subject} AND revoked_at IS NULL AND expires_at > ${at} ORDER BY created_at, id`;
      return (rows as Row[]).map(toGrant);
    },
    async revokeGrant(id, at, subject) {
      return sql.begin(async (tx) => {
        const rows =
          (await tx`UPDATE kit_auth_oauth_grants SET revoked_at = ${at}, version = version + 1
          WHERE id = ${id} AND revoked_at IS NULL AND (${subject ?? null}::text IS NULL OR subject = ${subject ?? null})
          RETURNING *`) as Row[];
        return (await end(tx, rows))[0] ?? null;
      });
    },
    async revokeGrantsOf(subject, at) {
      return sql.begin("ISOLATION LEVEL READ COMMITTED", async (tx) => {
        // The codes first: this waits for a grant being written from one of them, and the next statement then sees that grant.
        await tx`UPDATE kit_auth_oauth_codes SET grant_id = ${REPLAYED}, used_at = COALESCE(used_at, ${at})
          WHERE subject = ${subject} AND grant_id IS NULL`;
        const rows =
          (await tx`UPDATE kit_auth_oauth_grants SET revoked_at = ${at}, version = version + 1
          WHERE subject = ${subject} AND revoked_at IS NULL RETURNING *`) as Row[];
        return end(tx, rows);
      });
    },
    async purge(before, unusedClientsBefore) {
      await sql`DELETE FROM kit_auth_oauth_codes WHERE expires_at < ${before}`;
      await sql`DELETE FROM kit_auth_oauth_tokens WHERE expires_at < ${before}`;
      await sql`DELETE FROM kit_auth_oauth_tickets WHERE expires_at < ${before}`;
      await sql`DELETE FROM kit_auth_oauth_grants WHERE COALESCE(revoked_at, expires_at) < ${before}`;
      await removeUnused(
        (tx) => tx`SELECT c.id FROM kit_auth_oauth_clients c
          WHERE ((c.kind = 'registered' AND c.created_at < ${unusedClientsBefore})
              OR (c.kind = 'metadata' AND c.expires_at < ${before}))
            AND NOT EXISTS (SELECT 1 FROM kit_auth_oauth_grants g WHERE g.client_id = c.id)
          FOR UPDATE SKIP LOCKED`,
      );
    },
  };
}

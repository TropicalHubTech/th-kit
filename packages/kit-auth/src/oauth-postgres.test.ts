import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createPostgresOAuthStore } from "./oauth-postgres.ts";
import type { OAuthStore } from "./oauth-store.ts";
import { runOAuthStoreConformance } from "./oauth-testing.ts";

const url = Bun.env.TEST_DATABASE_URL;
const sql = url ? new Bun.SQL(url) : undefined;

beforeAll(async () => {
  if (sql) await sql.unsafe(await Bun.file(new URL("../sql/auth.sql", import.meta.url)).text());
});
afterAll(async () => {
  await sql?.close();
});

runOAuthStoreConformance(
  "postgres",
  async () => ({ store: createPostgresOAuthStore(sql as InstanceType<typeof Bun.SQL>) }),
  !url,
);

describe.skipIf(!url)("an app being allowed while unused apps are removed", () => {
  const registeredAt = new Date(Date.UTC(2020, 0, 1));
  const cutoff = new Date(Date.UTC(2020, 0, 2));

  /** Runs `remove` while the grant of its app is written but not committed yet, and answers whether each is still there. */
  async function race(remove: (store: OAuthStore, network: string) => Promise<unknown>) {
    const pool = sql as InstanceType<typeof Bun.SQL>;
    const store = createPostgresOAuthStore(pool);
    const id = crypto.randomUUID();
    const network = `net-${id}`;
    await store.saveClient({
      id: `client-${id}`,
      kind: "registered",
      name: "Assistant",
      uri: null,
      logoUri: null,
      redirectUris: ["https://assistant.example/callback"],
      createdAt: registeredAt,
      expiresAt: null,
      network,
    });
    const grant = {
      id,
      version: 1,
      subject: `person-${id}`,
      clientId: `client-${id}`,
      scopes: ["read"],
      resource: "https://app.example/mcp",
      createdAt: new Date(),
      lastUsedAt: null,
      revokedAt: null,
      expiresAt: new Date(Date.now() + 86_400_000),
    };
    const hash = `token-${id}`;
    const expiresAt = grant.expiresAt;
    const isWaiting = async (text: string) => {
      const [row] = await pool`SELECT count(*)::int AS total FROM pg_stat_activity
        WHERE wait_event_type = 'Lock' AND query ILIKE ${`%${text}%`} AND pid <> pg_backend_pid()`;
      return row.total > 0;
    };
    const until = async (isReady: () => boolean | Promise<boolean>) => {
      while (!(await isReady())) await Bun.sleep(5);
    };
    let allowing: Promise<boolean> | undefined;
    let removing: Promise<unknown> | undefined;
    // A row with the same key, not committed, holds the grant open right before its end.
    await pool.begin(async (tx) => {
      await tx`INSERT INTO kit_auth_oauth_grants (id, version, subject, client_id, scopes, resource, created_at, expires_at)
        VALUES (${`blocker-${id}`}, 1, 'nobody', 'nobody', '[]'::jsonb, 'none', now(), now())`;
      await tx`INSERT INTO kit_auth_oauth_tokens (hash, kind, grant_id, expires_at)
        VALUES (${hash}, 'access', ${`blocker-${id}`}, now())`;
      allowing = store.createGrant(
        grant,
        [{ hash, kind: "access", grantId: grant.id, expiresAt, usedAt: null }],
        "no code",
      );
      await until(() => isWaiting("INSERT INTO kit_auth_oauth_tokens"));
      let isRemoved = false;
      removing = remove(store, network).finally(() => {
        isRemoved = true;
      });
      await until(async () => isRemoved || (await isWaiting("DELETE FROM kit_auth_oauth_clients")));
      await tx`DELETE FROM kit_auth_oauth_grants WHERE id = ${`blocker-${id}`}`;
    });
    const isAllowed = await allowing;
    await removing;
    const hasClient = (await store.findClient(grant.clientId)) !== null;
    await pool`DELETE FROM kit_auth_oauth_grants WHERE id = ${grant.id}`;
    await pool`DELETE FROM kit_auth_oauth_clients WHERE id = ${grant.clientId}`;
    return { isAllowed, hasClient };
  }

  test("eviction leaves the app its new grant needs", async () => {
    expect(
      await race((store, network) => store.evictUnusedRegisteredClients(cutoff, 10, network)),
    ).toEqual({ isAllowed: true, hasClient: true });
  });

  test("purge leaves the app its new grant needs", async () => {
    expect(await race((store) => store.purge(registeredAt, cutoff))).toEqual({
      isAllowed: true,
      hasClient: true,
    });
  });
});

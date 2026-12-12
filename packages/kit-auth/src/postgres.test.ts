import { afterAll, beforeAll, expect, test } from "bun:test";
import { defineAuth } from "./auth.ts";
import { createFakeDelivery, createFakeHasher } from "./memory.ts";
import { createPostgresAuthStore } from "./postgres.ts";
import { runAuthConformance } from "./testing.ts";

const url = Bun.env.TEST_DATABASE_URL;
const sql = url ? new Bun.SQL(url) : undefined;

// The rules must also hold where the database default is stricter than READ COMMITTED. A database of its own, so that nothing
// else sharing the server is touched.
const strictName = `kit_auth_strict_${process.pid}`;
const strictUrl = url
  ? Object.assign(new URL(url), { pathname: `/${strictName}` }).href
  : undefined;
let strict: InstanceType<typeof Bun.SQL> | undefined;

const schema = () => Bun.file(new URL("../sql/auth.sql", import.meta.url)).text();

beforeAll(async () => {
  if (!sql || !strictUrl) return;
  await sql.unsafe(await schema());
  await sql.unsafe(`CREATE DATABASE ${strictName}`);
  await sql.unsafe(
    `ALTER DATABASE ${strictName} SET default_transaction_isolation = 'repeatable read'`,
  );
  strict = new Bun.SQL(strictUrl);
  await strict.unsafe(await schema());
});
afterAll(async () => {
  await strict?.close();
  await sql?.unsafe(`DROP DATABASE IF EXISTS ${strictName} WITH (FORCE)`);
  await sql?.close();
});

runAuthConformance(
  "postgres",
  async () => ({ store: createPostgresAuthStore(sql as InstanceType<typeof Bun.SQL>) }),
  !url,
);
runAuthConformance(
  "postgres, repeatable read by default",
  async () => ({ store: createPostgresAuthStore(strict as InstanceType<typeof Bun.SQL>) }),
  !url,
);

// The application's account queries share the pool with the store: holding a connection while they run would exhaust it.
test.skipIf(!url)(
  "many password changes at once on a small shared pool all settle",
  async () => {
    const pool = new Bun.SQL(url as string, { max: 2 });
    try {
      await pool.unsafe(`CREATE TABLE IF NOT EXISTS shared_pool_accounts
      (id text PRIMARY KEY, email text UNIQUE, epoch integer NOT NULL DEFAULT 0, password text)`);
      const emails = Array.from({ length: 6 }, () => `u-${crypto.randomUUID()}@example.test`);
      const hasher = createFakeHasher();
      for (const email of emails)
        await pool`INSERT INTO shared_pool_accounts VALUES (${email}, ${email}, 0, ${await hasher.hash("the first password")})`;
      const read = async (email: string) => {
        const [row] = await pool`SELECT * FROM shared_pool_accounts WHERE email = ${email}`;
        return row ? { id: row.id, email: row.email, active: true, epoch: row.epoch } : null;
      };
      const auth = defineAuth({
        secret: "Zk3vP9qL1xW8sN4tB7yD2mH6jR0cF5aU",
        store: createPostgresAuthStore(pool),
        accounts: {
          findByEmail: read,
          findById: read,
          bumpEpoch: async (id) => {
            await pool`UPDATE shared_pool_accounts SET epoch = epoch + 1 WHERE id = ${id}`;
          },
        },
        methods: {
          password: {
            storage: {
              findByEmail: async (email) =>
                (await pool`SELECT password FROM shared_pool_accounts WHERE email = ${email}`)[0]
                  ?.password ?? null,
              save: async (id, hash) => {
                await pool`UPDATE shared_pool_accounts SET password = ${hash} WHERE id = ${id}`;
              },
            },
            hasher,
          },
        },
        deliverCode: createFakeDelivery().deliver,
        allowFakes: true,
      });
      const sessions = await Promise.all(
        emails.map((email, index) =>
          auth.signInWithPassword({
            email,
            password: "the first password",
            ip: `198.51.100.${index}`,
          }),
        ),
      );
      const changes = sessions.flatMap((session, index) =>
        Array.from({ length: 4 }, (_, turn) =>
          auth.setPassword({
            sessionToken: session.token,
            currentPassword: "the first password",
            newPassword: `another password ${turn}`,
            ip: `203.0.${turn}.${index}`,
          }),
        ),
      );
      const results = await Promise.allSettled(changes);
      // One change per account wins; the others find their session gone or the password already changed.
      expect(
        results.filter((result) => result.status === "fulfilled").length,
      ).toBeGreaterThanOrEqual(emails.length);
    } finally {
      await pool.close();
    }
  },
  20_000,
);

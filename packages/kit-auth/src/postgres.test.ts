import { afterAll, beforeAll } from "bun:test";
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

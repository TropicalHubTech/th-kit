import { afterAll, beforeAll } from "bun:test";
import { createPostgresOAuthStore } from "./oauth-postgres.ts";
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

import { afterAll, beforeAll } from "bun:test";
import { createPostgresAuthStore } from "./postgres.ts";
import { runAuthConformance } from "./testing.ts";

const url = Bun.env.TEST_DATABASE_URL;
const sql = url ? new Bun.SQL(url) : undefined;

beforeAll(async () => {
  await sql?.unsafe(await Bun.file(new URL("../sql/auth.sql", import.meta.url)).text());
});
afterAll(() => sql?.close());

runAuthConformance(
  "postgres",
  async () => ({ store: createPostgresAuthStore(sql as InstanceType<typeof Bun.SQL>) }),
  !url,
);

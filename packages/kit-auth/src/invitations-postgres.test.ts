import { afterAll, beforeAll } from "bun:test";
import { createPostgresInvitationStore } from "./invitations-postgres.ts";
import { runInvitationConformance } from "./invitations-testing.ts";

const url = Bun.env.TEST_DATABASE_URL;
const sql = url ? new Bun.SQL(url) : undefined;

beforeAll(async () => {
  if (sql) await sql.unsafe(await Bun.file(new URL("../sql/auth.sql", import.meta.url)).text());
});
afterAll(async () => {
  await sql?.close();
});

runInvitationConformance(
  "postgres",
  async () => ({ store: createPostgresInvitationStore(sql as InstanceType<typeof Bun.SQL>) }),
  !url,
);

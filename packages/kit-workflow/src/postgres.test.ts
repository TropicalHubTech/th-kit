import { afterAll, describe, expect, test } from "bun:test";
import { ConcurrencyError } from "./errors.ts";
import {
  createPostgresEventStore,
  fromBunSql,
  isUniqueViolation,
  migrateWorkflowEvents,
} from "./postgres.ts";
import { runEventStoreConformance, runWorkflowConformance } from "./testing.ts";

const url = Bun.env.TEST_DATABASE_URL;
const sql = url ? new Bun.SQL(url) : undefined;
afterAll(() => sql?.close());

// The table cannot be truncated (that is the point), so every test uses run ids of its own and shares one migrated table.
async function freshStore() {
  const db = fromBunSql(sql as Bun.SQL);
  await migrateWorkflowEvents(db);
  return { store: createPostgresEventStore(db) };
}

runEventStoreConformance("postgres", freshStore, !url);
runWorkflowConformance("postgres", freshStore, !url);

describe.skipIf(!url)("postgres specifics", () => {
  test("the migration is idempotent", async () => {
    const db = fromBunSql(sql as Bun.SQL);
    await migrateWorkflowEvents(db);
    await migrateWorkflowEvents(db);
  });

  test("the log is immutable at the database: update, delete and truncate are refused", async () => {
    const { store } = await freshStore();
    const runId = `immutable-${crypto.randomUUID()}`;
    await store.append(runId, 0, [{ type: "run_started", workflow: "w", input: {} }]);
    await expect(
      sql?.unsafe("UPDATE workflow_events SET type = 'x' WHERE run_id = $1", [runId]),
    ).rejects.toThrow(/append-only/);
    await expect(
      sql?.unsafe("DELETE FROM workflow_events WHERE run_id = $1", [runId]),
    ).rejects.toThrow(/append-only/);
    await expect(sql?.unsafe("TRUNCATE workflow_events")).rejects.toThrow(/append-only/);
    expect(await store.load(runId)).toHaveLength(1);
  });

  test("the duplicate-key error (SQLSTATE 23505, in errno) is what the store turns into a concurrency error", async () => {
    const runId = `dup-${crypto.randomUUID()}`;
    await sql?.unsafe(
      "INSERT INTO workflow_events (run_id, seq, type, at, payload) VALUES ($1, 1, 'x', now(), '{}'::jsonb)",
      [runId],
    );
    const error = await sql
      ?.unsafe(
        "INSERT INTO workflow_events (run_id, seq, type, at, payload) VALUES ($1, 1, 'x', now(), '{}'::jsonb)",
        [runId],
      )
      .catch((caught: unknown) => caught);
    expect(isUniqueViolation(error)).toBe(true);
    const { store } = await freshStore();
    await expect(
      store.append(runId, 0, [{ type: "run_started", workflow: "w", input: {} }]),
    ).rejects.toBeInstanceOf(ConcurrencyError);
  });

  test("isUniqueViolation ignores other errors", () => {
    expect(isUniqueViolation({ errno: "40001" })).toBe(false);
    expect(isUniqueViolation({ code: "23505" })).toBe(false);
    expect(isUniqueViolation(new Error("boom"))).toBe(false);
  });
});

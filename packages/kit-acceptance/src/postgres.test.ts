import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { createPostgresAcceptanceStore } from "./postgres.ts";
import { runAcceptanceVersionedConformance } from "./testing.ts";
import { AcceptanceConflictCode } from "./version.ts";

const url = Bun.env.TEST_DATABASE_URL;
const sql = url ? new Bun.SQL(url) : undefined;
const other = url ? new Bun.SQL(url) : undefined;
const migration = () => Bun.file(new URL("../sql/acceptance.sql", import.meta.url)).text();

beforeAll(async () => {
  if (sql) await sql.unsafe(await migration());
});
afterAll(async () => {
  await sql?.close();
  await other?.close();
});

// The tables are shared by the run, so every test works on record ids of its own.
runAcceptanceVersionedConformance(
  "postgres",
  ({ now }) => ({
    store: createPostgresAcceptanceStore(sql as Bun.SQL, { now }),
    prepareRecord: () => crypto.randomUUID(),
  }),
  !url,
);

describe.skipIf(!url)("postgres acceptance store", () => {
  const fresh = () => ({ slug: "pricing-check", recordId: crypto.randomUUID() });
  const approval = { decision: "approved", reviewer: "Ada Lovelace", comment: "" } as const;

  /** Resolves once another connection waits on a lock, so the order of the two transactions is not left to chance. */
  async function someoneWaits(db: Bun.SQL): Promise<void> {
    for (let attempt = 0; attempt < 200; attempt += 1) {
      const rows = await db`SELECT 1 FROM pg_stat_activity
        WHERE wait_event_type = 'Lock' AND query LIKE '%kit_acceptance_deliveries%'`;
      if (rows.length > 0) return;
      await Bun.sleep(5);
    }
    throw new Error("nobody waited for the delivery");
  }

  test("the migration is idempotent and keeps what is there", async () => {
    const store = createPostgresAcceptanceStore(sql as Bun.SQL);
    const target = fresh();
    const recorded = await store.record({ ...target, ...approval });
    await sql?.unsafe(await migration());
    expect(await store.history(target)).toEqual([recorded]);
  });

  test("an approval that waited for a publication is judged against the new version", async () => {
    const db = sql as Bun.SQL;
    const store = createPostgresAcceptanceStore(other as Bun.SQL);
    const target = fresh();
    await store.publish(target, { version: "1.0.0" });
    let attempt: Promise<unknown> | undefined;
    await db.begin(async (tx) => {
      await tx`UPDATE kit_acceptance_deliveries SET version = '1.1.0', revision = revision + 1
        WHERE record_id = ${target.recordId}`;
      // The answer arrives while the publication has not committed yet.
      attempt = store.record({ ...target, ...approval, version: "1.0.0" }).catch((error) => error);
      await someoneWaits(db);
    });
    expect(await attempt).toMatchObject({ code: AcceptanceConflictCode.VersionChanged });
    expect(await store.history(target)).toEqual([]);
  });

  test("two processes answering at once get sequences of their own", async () => {
    const stores = [sql, other].map((db) => createPostgresAcceptanceStore(db as Bun.SQL));
    const target = fresh();
    await Promise.all(
      Array.from({ length: 12 }, (_, index) =>
        (stores[index % 2] as (typeof stores)[number]).record({ ...target, ...approval }),
      ),
    );
    const rows = await (sql as Bun.SQL)`SELECT sequence FROM kit_acceptance_decisions
      WHERE record_id = ${target.recordId} ORDER BY sequence`;
    expect(rows.map((row: { sequence: number }) => row.sequence)).toEqual(
      Array.from({ length: 12 }, (_, index) => index + 1),
    );
  });

  test("the time of an answer comes from the database when no clock is given", async () => {
    const store = createPostgresAcceptanceStore(sql as Bun.SQL);
    const target = fresh();
    const recorded = await store.record({ ...target, ...approval });
    const [row] = await (sql as Bun.SQL)`SELECT now() AS at`;
    expect(Math.abs(Date.parse(recorded.recordedAt) - new Date(row.at).getTime())).toBeLessThan(
      60_000,
    );
    expect(await store.latest(target)).toEqual(recorded);
  });

  test("inside the transaction of the application, an answer is kept or lost with it", async () => {
    const db = sql as Bun.SQL;
    const store = createPostgresAcceptanceStore(db);
    const target = fresh();
    const attempt = db.begin(async (tx) => {
      await createPostgresAcceptanceStore(tx).record({ ...target, ...approval });
      throw new Error("the application failed after the answer");
    });
    await expect(attempt).rejects.toThrow("after the answer");
    expect(await store.history(target)).toEqual([]);

    await store.publish(target, { version: "2" });
    await db.begin(async (tx) => {
      const held = createPostgresAcceptanceStore(tx);
      // A refusal records nothing and leaves the transaction usable.
      await expect(held.record({ ...target, ...approval, version: "1" })).rejects.toMatchObject({
        code: AcceptanceConflictCode.VersionChanged,
      });
      await held.record({ ...target, ...approval, version: "2" });
    });
    expect((await store.history(target)).map((answer) => answer.version)).toEqual(["2"]);
  });

  test("a record type keeps its own answers", async () => {
    const store = createPostgresAcceptanceStore(sql as Bun.SQL);
    const target = fresh();
    await store.record({ ...target, objectType: "deals", ...approval });
    expect(await store.latest(target)).toBeNull();
    expect((await store.latest({ ...target, objectType: "deals" }))?.decision).toBe("approved");
  });
});

import { afterAll, describe, expect, test } from "bun:test";
import { createWorker, defineJob } from "./index.ts";
import {
  createPostgresDriver,
  createPostgresStore,
  enqueueJob,
  fromBunSql,
  type PostgresClient,
} from "./postgres.ts";
import { runQueueConformance } from "./testing.ts";

const url = Bun.env.TEST_DATABASE_URL;
const sql = url ? new Bun.SQL(url) : undefined;
afterAll(() => sql?.close());

async function fresh(): Promise<void> {
  if (!sql) throw new Error("no database");
  await sql.unsafe(await Bun.file(new URL("../sql/queue.sql", import.meta.url)).text());
  await sql.unsafe("TRUNCATE jobs RESTART IDENTITY");
}

runQueueConformance(
  "postgres",
  async (clock) => {
    await fresh();
    return { driver: () => createPostgresDriver({ url: url as string, clock }) };
  },
  !url,
);

const asPayload = (value: unknown) => value as { n?: number };

describe.skipIf(!url)("postgres specifics", () => {
  test("a job enqueued in a transaction exists only if the transaction committed", async () => {
    await fresh();
    const job = defineJob({ kind: "pg.tx", schema: asPayload, handler: async () => {} });
    await sql?.begin(async (tx) => {
      await enqueueJob(fromBunSql(tx), job, { n: 1 });
    });
    await expect(
      sql?.begin(async (tx) => {
        await enqueueJob(fromBunSql(tx), job, { n: 2 });
        throw new Error("rollback");
      }),
    ).rejects.toThrow("rollback");
    const rows = await sql?.unsafe("SELECT payload FROM jobs");
    expect(rows?.length).toBe(1);
  });

  test("each queue opens its own pool sized slots + 1, plus a system pool: a slow queue cannot starve the default one", () => {
    const sizes: number[] = [];
    const driver = createPostgresDriver({
      connect: (max): PostgresClient => {
        sizes.push(max);
        return fromBunSql(sql as never);
      },
    });
    const job = defineJob({ kind: "pg.pools", schema: asPayload, handler: async () => {} });
    const slow = defineJob({
      kind: "pg.pools.slow",
      queue: "external",
      schema: asPayload,
      handler: async () => {},
    });
    const worker = createWorker({ driver, jobs: [job, slow], queues: { default: 4, external: 2 } });
    return worker.processAvailable().then(async () => {
      expect(sizes).toEqual([5, 3]);
      await worker.sweep();
      expect(sizes).toEqual([5, 3, 3]); // the system pool is opened for maintenance, never shared with a queue
    });
  });

  test("a job enqueued while the worker sleeps starts through LISTEN/NOTIFY, not the poll", async () => {
    await fresh();
    let startedAt = 0;
    const job = defineJob({
      kind: "pg.notify",
      schema: asPayload,
      handler: async () => void (startedAt = Date.now()),
    });
    // Poll parked far away: only the NOTIFY wake-up can start it in time.
    const worker = createWorker({
      driver: createPostgresDriver({ url: url as string }),
      jobs: [job],
      queues: { default: 1 },
      timing: { pollMs: 30_000, sweepMs: 60_000 },
    });
    await worker.start();
    await Bun.sleep(100);
    const enqueuedAt = Date.now();
    await enqueueJob(fromBunSql(sql as never), job, {});
    const deadline = Date.now() + 3_000;
    while (!startedAt && Date.now() < deadline) await Bun.sleep(5);
    await worker.stop();
    expect(startedAt).toBeGreaterThan(0);
    expect(startedAt - enqueuedAt).toBeLessThan(1_500);
    expect(worker.stats().listening).toBe(true);
  });

  test("the claim is one statement: it uses the claim index and locks only what it takes", async () => {
    await fresh();
    const store = createPostgresStore(fromBunSql(sql as never));
    for (let n = 0; n < 5; n++)
      await store.enqueue({ queue: "default", kind: "pg.claim", payload: { n }, maxAttempts: 1 });
    const taken = await store.claim({
      queue: "default",
      workerId: "a",
      kinds: ["pg.claim"],
      limit: 2,
    });
    expect(taken.length).toBe(2);
    const states = await sql?.unsafe(
      "SELECT status, count(*)::int AS n FROM jobs GROUP BY status ORDER BY status",
    );
    expect(states).toEqual([
      { status: "queued", n: 3 },
      { status: "running", n: 2 },
    ]);
  });
});

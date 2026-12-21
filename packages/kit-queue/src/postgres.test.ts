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

  test("a failure whose message has bytes Postgres refuses is still recorded, not left running", async () => {
    await fresh();
    const job = defineJob({
      kind: "pg.nul",
      schema: asPayload,
      handler: async () => {
        throw new Error("unexpected token \u0000 in the answer");
      },
    });
    const driver = createPostgresDriver({ url: url as string });
    const worker = createWorker({ driver, jobs: [job], queues: { default: 1 } });
    try {
      const added = await enqueueJob(fromBunSql(sql as Bun.SQL), job, {});
      await worker.processAvailable();
      const store = createPostgresStore(fromBunSql(sql as Bun.SQL));
      expect((await store.inspect(added.id))?.status).toBe("failed");
    } finally {
      await driver.close();
    }
  });

  test("the migration adds the concurrency key to a table created before it", async () => {
    await fresh();
    await sql?.unsafe("ALTER TABLE jobs DROP COLUMN concurrency_key");
    await fresh();
    const job = defineJob({ kind: "pg.upgrade", schema: asPayload, handler: async () => {} });
    const added = await enqueueJob(fromBunSql(sql as Bun.SQL), job, {}, { concurrencyKey: "a" });
    const store = createPostgresStore(fromBunSql(sql as Bun.SQL));
    expect((await store.inspect(added.id))?.concurrencyKey).toBe("a");
  });

  test("claimers racing over jobs of one key never both win", async () => {
    await fresh();
    const job = defineJob({ kind: "pg.race", schema: asPayload, handler: async () => {} });
    const pools = Array.from({ length: 6 }, () => new Bun.SQL(url as string, { max: 1 }));
    try {
      const stores = pools.map((pool) => createPostgresStore(fromBunSql(pool)));
      for (let round = 0; round < 30; round++) {
        await enqueueJob(fromBunSql(sql as Bun.SQL), job, {}, { concurrencyKey: "a" });
        await enqueueJob(fromBunSql(sql as Bun.SQL), job, {}, { concurrencyKey: "a" });
        const claims = await Promise.all(
          stores.map((store, index) =>
            store.claim({ queue: job.queue, workerId: `w${index}`, kinds: [job.kind], limit: 5 }),
          ),
        );
        const won = claims.flat();
        expect(won).toHaveLength(1);
        await sql?.unsafe("TRUNCATE jobs");
      }
    } finally {
      await Promise.all(pools.map((pool) => pool.close()));
    }
  });

  test("a claim that raced another for the same key is refused by the index and gives way", async () => {
    await fresh();
    const job = defineJob({ kind: "pg.window", schema: asPayload, handler: async () => {} });
    const pool = sql as Bun.SQL;
    const add = (priority: number) =>
      enqueueJob(fromBunSql(pool), job, {}, { concurrencyKey: "a", priority });
    const claim = (db: Bun.SQL, workerId: string) =>
      createPostgresStore(fromBunSql(db)).claim({
        queue: job.queue,
        workerId,
        kinds: [job.kind],
        limit: 5,
      });
    const blocked = async () =>
      (await pool.unsafe("SELECT 1 FROM pg_stat_activity WHERE wait_event_type = 'Lock'")).length >
      0;
    await add(0);
    let second: Promise<unknown[]> | undefined;
    await pool.begin(async (tx) => {
      expect(await claim(tx as unknown as Bun.SQL, "a")).toHaveLength(1);
      // Ahead of the claimed job, so a claimer that cannot see the uncommitted claim takes it for the first one waiting.
      await add(-1);
      let settled = false;
      second = claim(pool, "b").finally(() => {
        settled = true;
      });
      while (!settled && !(await blocked())) await Bun.sleep(5);
    });
    expect(await second).toEqual([]);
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

  test("the hot paths are one round trip each: enqueue, claim (a whole batch), lease renewal (every job at once) and completion", async () => {
    await fresh();
    let queries = 0;
    const counting = {
      query: <T>(text: string, params?: unknown[]) => {
        queries++;
        return fromBunSql(sql as never).query<T>(text, params);
      },
    };
    const store = createPostgresStore(counting);
    const round = async <T>(action: () => Promise<T>): Promise<[T, number]> => {
      queries = 0;
      const result = await action();
      return [result, queries];
    };
    for (let n = 0; n < 5; n++) {
      const [, trips] = await round(() =>
        store.enqueue({ queue: "default", kind: "pg.claim", payload: { n }, maxAttempts: 1 }),
      );
      expect(trips).toBe(1);
    }
    const [taken, claimTrips] = await round(() =>
      store.claim({ queue: "default", workerId: "a", kinds: ["pg.claim"], limit: 4 }),
    );
    expect([taken.length, claimTrips]).toEqual([4, 1]);
    const [, emptyTrips] = await round(() =>
      store.claim({ queue: "other", workerId: "a", kinds: ["pg.claim"], limit: 4 }),
    );
    expect(emptyTrips).toBe(1);
    const [renewed, renewTrips] = await round(() =>
      store.renewLeases(
        taken.map((job) => job.id),
        "a",
      ),
    );
    expect([renewed.length, renewTrips]).toEqual([4, 1]);
    const [, completeTrips] = await round(() =>
      store.complete(taken[0]?.id as string, "a", { clearPayload: false }),
    );
    expect(completeTrips).toBe(1);
    // The claim locks exactly what it takes: 4 running, 1 left for others.
    const states = await sql?.unsafe(
      "SELECT status, count(*)::int AS n FROM jobs GROUP BY status ORDER BY status",
    );
    expect(states).toEqual([
      { status: "queued", n: 1 },
      { status: "running", n: 3 },
      { status: "succeeded", n: 1 },
    ]);
  });
});

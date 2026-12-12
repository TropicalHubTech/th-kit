// The producer side of the queue comparison: schema setup, a backlog released at a known instant, a steady enqueue rate and an
// enqueue throughput test. Each tool is driven through its own public enqueue API (the backlog uses the bulk path where the tool
// has one; kit-queue has none, so it inserts the rows with one SQL statement, which is its fastest path and favours it slightly).
import { Logger, makeWorkerUtils, runMigrations } from "graphile-worker";
import { PgBoss } from "pg-boss";
import { defineJob } from "../../packages/kit-queue/src/index.ts";
import { enqueueJob, fromBunSql } from "../../packages/kit-queue/src/postgres.ts";

const [command, tool, ...rest] = process.argv.slice(2) as [string, string, ...string[]];
const url = Bun.env.DATABASE_URL as string;
const root = new URL("../..", import.meta.url).pathname;

const kitJob = defineJob({
  kind: "bench.noop",
  schema: (value: unknown) => value as { t?: number },
  attempts: 2,
  handler: async () => {},
});

async function open() {
  if (tool === "kit") {
    const sql = new Bun.SQL(url, { max: 12 });
    const db = fromBunSql(sql);
    return {
      add: (payload: { t?: number }) => enqueueJob(db, kitJob, payload),
      backlog: async (count: number, releaseAtMs: number) => {
        await sql.unsafe(
          `INSERT INTO jobs (queue, kind, payload, max_attempts, run_at)
           SELECT 'default', 'bench.noop', jsonb_build_object('n', n), 2, to_timestamp(${releaseAtMs} / 1000.0) FROM generate_series(1, ${count}) AS n`,
        );
      },
      close: () => sql.close(),
    };
  }
  if (tool === "graphile") {
    const utils = await makeWorkerUtils({
      connectionString: url,
      maxPoolSize: 12,
      logger: new Logger(() => () => {}),
    });
    return {
      add: (payload: { t?: number }) => utils.addJob("noop", payload, { maxAttempts: 2 }),
      backlog: async (count: number, releaseAtMs: number) => {
        const specs = Array.from({ length: count }, (_, n) => ({
          identifier: "noop",
          payload: { n },
          maxAttempts: 2,
          runAt: new Date(releaseAtMs),
        }));
        for (let offset = 0; offset < specs.length; offset += 5_000)
          await utils.addJobs(specs.slice(offset, offset + 5_000));
      },
      close: () => utils.release(),
    };
  }
  const boss = new PgBoss({ connectionString: url, max: 12, useListenNotify: true });
  boss.on("error", (error) => console.error("pg-boss error", error));
  await boss.start();
  return {
    add: (payload: { t?: number }) => boss.send("noop", payload),
    backlog: async (count: number, releaseAtMs: number) => {
      const jobs = Array.from({ length: count }, (_, n) => ({
        data: { n },
        startAfter: new Date(releaseAtMs),
      }));
      for (let offset = 0; offset < jobs.length; offset += 5_000)
        await boss.insert("noop", jobs.slice(offset, offset + 5_000));
    },
    close: () => boss.stop({ graceful: false }),
  };
}

if (command === "setup") {
  if (tool === "kit") {
    const sql = new Bun.SQL(url, { max: 1 });
    await sql.unsafe(await Bun.file(`${root}packages/kit-queue/sql/queue.sql`).text());
    await sql.close();
  } else if (tool === "graphile") await runMigrations({ connectionString: url });
  else {
    const boss = new PgBoss({ connectionString: url, max: 4 });
    boss.on("error", (error) => console.error("pg-boss error", error));
    await boss.start();
    // retryLimit 1 = two attempts in total, like the other tools; notify wakes idle workers through LISTEN/NOTIFY.
    await boss.createQueue("noop", { retryLimit: 1, notify: true });
    await boss.stop({ graceful: false });
  }
} else if (command === "backlog") {
  const queue = await open();
  await queue.backlog(Number(rest[0]), Number(rest[1]));
  await queue.close();
} else if (command === "rate") {
  const [rate, seconds] = rest.map(Number) as [number, number];
  const queue = await open();
  const started = performance.now();
  const total = rate * seconds;
  for (let index = 0; index < total; index++) {
    const wait = started + (index * 1000) / rate - performance.now();
    if (wait > 0) await Bun.sleep(wait);
    await queue.add({ t: Date.now() });
  }
  await queue.close();
} else if (command === "enqueue") {
  const [total, producers] = rest.map(Number) as [number, number];
  const queue = await open();
  let next = 0;
  const started = performance.now();
  await Promise.all(
    Array.from({ length: producers }, async () => {
      while (next < total) {
        next += 1;
        await queue.add({});
      }
    }),
  );
  console.log(
    `ENQUEUE ${JSON.stringify({ perSecond: total / ((performance.now() - started) / 1000) })}`,
  );
  await queue.close();
} else throw new Error(`unknown command ${command}`);
console.log("DONE");
process.exit(0);

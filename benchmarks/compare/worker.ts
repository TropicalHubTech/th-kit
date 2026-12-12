// One worker process of the queue comparison. The job does nothing: only the queue's own work is measured.
// Prints `ready` when it can claim jobs and, on SIGTERM, one `RESULT {...}` line with its latencies and counters.
import { Logger, run } from "graphile-worker";
import { PgBoss } from "pg-boss";
import { createWorker, defineJob } from "../../packages/kit-queue/src/index.ts";
import { createPostgresDriver } from "../../packages/kit-queue/src/postgres.ts";

const tool = process.argv[2];
const url = Bun.env.DATABASE_URL as string;
const concurrency = Number(Bun.env.CONCURRENCY ?? 8);
const poolSize = concurrency + 4;

const latencies: number[] = [];
let processed = 0;
let firstAt = 0;
let lastAt = 0;
const record = (payload: { t?: number }) => {
  const now = Date.now();
  if (firstAt === 0) firstAt = now;
  lastAt = now;
  processed += 1;
  if (payload.t) latencies.push(now - payload.t);
};

let stop: () => Promise<void>;

if (tool === "kit") {
  const job = defineJob({
    kind: "bench.noop",
    schema: (value: unknown) => value as { t?: number },
    attempts: 2,
    handler: async ({ payload }) => record(payload),
  });
  const worker = createWorker({
    driver: createPostgresDriver({ url }),
    jobs: [job],
    queues: { default: concurrency },
    timing: { pollMs: 1_000, sweepMs: 60_000, shutdownGraceMs: 5_000 },
  });
  await worker.start();
  stop = () => worker.stop();
} else if (tool === "graphile") {
  const runner = await run({
    connectionString: url,
    concurrency,
    maxPoolSize: poolSize,
    pollInterval: 1_000,
    noHandleSignals: true,
    // Its default logger prints a line per job; the other tools log nothing, so it is silenced.
    logger: new Logger(() => () => {}),
    taskList: { noop: async (payload) => record(payload as { t?: number }) },
  });
  stop = () => runner.stop();
} else if (tool === "pgboss") {
  const boss = new PgBoss({ connectionString: url, max: poolSize, useListenNotify: true });
  boss.on("error", (error) => console.error("pg-boss error", error));
  await boss.start();
  await boss.work(
    "noop",
    // One batch per fetch, as many jobs as the other tools have slots; the batch is settled with one command.
    {
      batchSize: concurrency,
      pollingIntervalSeconds: 1,
      notifyPollingIntervalSeconds: 1,
      burstWhenBatchFull: true,
    },
    async (jobs) => {
      await Promise.all(jobs.map(async (item) => record(item.data as { t?: number })));
    },
  );
  stop = () => boss.stop({ graceful: true, timeout: 5_000 });
} else throw new Error(`unknown tool ${tool}`);

console.log("ready");
process.on("SIGTERM", async () => {
  await stop();
  console.log(`RESULT ${JSON.stringify({ latencies, processed, firstAt, lastAt })}`);
  process.exit(0);
});

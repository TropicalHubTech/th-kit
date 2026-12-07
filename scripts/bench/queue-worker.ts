// One queue worker process for `bun run bench:queue`: a no-op job, concurrency from the environment, latencies reported on SIGTERM.
import { createWorker, defineJob } from "../../packages/kit-queue/src/index.ts";
import { createPostgresDriver } from "../../packages/kit-queue/src/postgres.ts";

const latencies: number[] = [];
const noop = defineJob({
  kind: "bench.noop",
  schema: (value: unknown) => value as { t?: number },
  attempts: 2,
  handler: async ({ payload }) => {
    if (payload.t) latencies.push(Date.now() - payload.t);
  },
});

const worker = createWorker({
  driver: createPostgresDriver({ url: Bun.env.DATABASE_URL as string }),
  jobs: [noop],
  queues: { default: Number(Bun.env.CONCURRENCY ?? 8) },
  timing: { pollMs: 1_000, sweepMs: 60_000, shutdownGraceMs: 5_000 },
});
await worker.start();
console.log("ready");
process.on("SIGTERM", async () => {
  await worker.stop();
  console.log(`RESULT ${JSON.stringify({ stats: worker.stats().queues, latencies })}`);
  process.exit(0);
});

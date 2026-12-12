// `bun run bench:queue`: throughput (claim + complete) and enqueue-to-start latency of kit-queue against a throwaway Postgres
// container, with 1, 4 and 16 worker processes. Writes docs/bench-queue-latest.json. The container is always removed.
import { $ } from "bun";
import { writeFileSync } from "node:fs";
import { enqueueJob, fromBunSql } from "../../packages/kit-queue/src/postgres.ts";
import { defineJob } from "../../packages/kit-queue/src/index.ts";
import { cleanRun, describeMachine, mergeBenchResults, ownContainer, qualityLog } from "./lib.ts";

const root = new URL("../..", import.meta.url).pathname;
const REPEATS = Number(Bun.env.BENCH_REPEATS ?? 3);
const BACKLOG = Number(Bun.env.BENCH_JOBS ?? 20_000);
const SLOTS = Number(Bun.env.BENCH_SLOTS ?? 8);
const RATE = Number(Bun.env.BENCH_RATE ?? 200);
const SECONDS = Number(Bun.env.BENCH_SECONDS ?? 8);
const WORKER_COUNTS = [1, 4, 16];

const name = `th-kit-bench-pg-${process.pid}`;
ownContainer(
  await $`docker run -d --rm --name ${name} -e POSTGRES_PASSWORD=bench -p 127.0.0.1::5432 postgres:17-alpine postgres -c max_connections=500`.text(),
);
const children: Array<ReturnType<typeof Bun.spawn>> = [];

async function main() {
  for (let attempt = 0; attempt < 60; attempt++) {
    if (
      (await $`docker exec ${name} pg_isready -U postgres -h 127.0.0.1`.quiet().nothrow())
        .exitCode === 0
    )
      break;
    await Bun.sleep(500);
  }
  const port = (await $`docker port ${name} 5432/tcp`.text())
    .trim()
    .split("\n")[0]
    ?.split(":")
    .pop();
  const url = `postgres://postgres:bench@127.0.0.1:${port}/postgres`;
  const sql = new Bun.SQL(url, { max: 4 });
  const schema = await Bun.file(`${root}packages/kit-queue/sql/queue.sql`).text();
  const version = (await sql.unsafe("SHOW server_version"))[0]?.server_version;

  async function reset() {
    await sql.unsafe(schema);
    await sql.unsafe("TRUNCATE jobs RESTART IDENTITY");
  }

  interface Child {
    process: ReturnType<typeof Bun.spawn>;
    reader: ReadableStreamDefaultReader<Uint8Array>;
    text: string;
  }
  const workers: Child[] = [];

  async function readMore(child: Child): Promise<boolean> {
    const { value, done } = await child.reader.read();
    if (done) return false;
    child.text += new TextDecoder().decode(value);
    return true;
  }

  async function spawnWorkers(count: number): Promise<void> {
    for (let index = 0; index < count; index++) {
      const process = Bun.spawn(["bun", `${root}scripts/bench/queue-worker.ts`], {
        env: { ...Bun.env, DATABASE_URL: url, CONCURRENCY: String(SLOTS) },
        stdout: "pipe",
        stderr: "inherit",
      });
      children.push(process);
      workers.push({
        process,
        reader: (process.stdout as ReadableStream<Uint8Array>).getReader(),
        text: "",
      });
    }
    await Promise.all(
      workers.map(async (child) => {
        while (!child.text.includes("ready"))
          if (!(await readMore(child))) throw new Error("worker exited before ready");
      }),
    );
  }

  async function stopWorkers(): Promise<{ latencies: number[]; processed: number[] }> {
    const results = await Promise.all(
      workers.splice(0).map(async (child) => {
        child.process.kill("SIGTERM");
        while (await readMore(child));
        await child.process.exited;
        const line = child.text.split("\n").find((entry) => entry.startsWith("RESULT "));
        return JSON.parse((line ?? "RESULT {}").slice(7)) as {
          stats?: { processed: number }[];
          latencies?: number[];
        };
      }),
    );
    children.length = 0;
    return {
      latencies: results.flatMap((result) => result.latencies ?? []),
      processed: results.map((result) => result.stats?.[0]?.processed ?? 0),
    };
  }

  async function throughput(workers: number): Promise<number> {
    await reset();
    // Claimable 3 seconds from now, so every worker is up and idle when the backlog opens.
    await sql.unsafe(
      `INSERT INTO jobs (queue, kind, payload, max_attempts, run_at)
       SELECT 'default', 'bench.noop', jsonb_build_object('n', n), 2, now() + interval '3 seconds' FROM generate_series(1, ${BACKLOG}) AS n`,
    );
    await spawnWorkers(workers);
    const deadline = Date.now() + 120_000;
    for (;;) {
      const [row] = await sql.unsafe(
        "SELECT count(*) FILTER (WHERE status = 'succeeded')::int AS done FROM jobs",
      );
      if (row.done === BACKLOG) break;
      if (Date.now() > deadline)
        throw new Error(`throughput run timed out at ${row.done}/${BACKLOG}`);
      await Bun.sleep(100);
    }
    const [span] = await sql.unsafe(
      "SELECT extract(epoch FROM max(finished_at) - min(run_at))::float AS seconds FROM jobs",
    );
    await stopWorkers();
    return BACKLOG / span.seconds;
  }

  async function latency(workers: number): Promise<number[]> {
    await reset();
    await spawnWorkers(workers);
    const job = defineJob({
      kind: "bench.noop",
      schema: (value: unknown) => value as { t?: number },
      attempts: 2,
      handler: async () => {},
    });
    const db = fromBunSql(sql);
    const started = performance.now();
    const total = RATE * SECONDS;
    for (let index = 0; index < total; index++) {
      const due = started + (index * 1000) / RATE;
      const wait = due - performance.now();
      if (wait > 0) await Bun.sleep(wait);
      await enqueueJob(db, job, { t: Date.now() });
    }
    await Bun.sleep(500);
    const { latencies } = await stopWorkers();
    if (latencies.length !== total)
      throw new Error(`latency run lost jobs: ${latencies.length}/${total}`);
    return latencies;
  }

  const median = (values: number[]) =>
    [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] as number;
  const quantile = (values: number[], q: number) =>
    [...values].sort((a, b) => a - b)[
      Math.min(values.length - 1, Math.floor(values.length * q))
    ] as number;

  const rows: Record<string, unknown>[] = [];
  for (const workers of WORKER_COUNTS) {
    const rates: number[] = [];
    const p50s: number[] = [];
    const p99s: number[] = [];
    for (let repeat = 0; repeat < REPEATS; repeat++) {
      const [rate, samples] = await cleanRun(`queue x${workers}`, async () => {
        return [await throughput(workers), await latency(workers)] as const;
      });
      rates.push(rate);
      p50s.push(quantile(samples, 0.5));
      p99s.push(quantile(samples, 0.99));
    }
    const row = {
      workers,
      slotsPerWorker: SLOTS,
      backlog: BACKLOG,
      jobsPerSecond: Math.round(median(rates)),
      latencyRatePerSecond: RATE,
      p50Ms: Number(median(p50s).toFixed(1)),
      p99Ms: Number(median(p99s).toFixed(1)),
    };
    console.log(JSON.stringify(row));
    rows.push(row);
  }
  await sql.close();
  if (!Bun.env.BENCH_SMOKE)
    writeFileSync(
      `${root}docs/bench-queue-latest.json`,
      `${JSON.stringify({ postgres: version, repeats: REPEATS, rows }, null, 2)}\n`,
    );
  mergeBenchResults({
    environment: await describeMachine(),
    queue: { postgres: version, repeats: REPEATS, quality: qualityLog, rows },
  });
}

try {
  await main();
} finally {
  for (const child of children) child.kill("SIGKILL");
  await $`docker stop ${name}`.quiet().nothrow();
}

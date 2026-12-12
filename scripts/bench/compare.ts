// `bun run bench:compare`: kit-queue against the other queues that need only Postgres (graphile-worker and pg-boss), on the SAME
// throwaway Postgres container, the same machine and the same load. Each tool gets its own fresh database per run, the same number
// of worker processes and slots, a connection pool of slots + 4 per process, a no-op job, two attempts and LISTEN/NOTIFY wake-ups
// with a 1 s polling backstop. Measures claim-and-complete throughput, enqueue-to-start latency, CPU (worker processes and the
// Postgres container) and enqueue throughput. Median of REPEATS runs. The other tools are installed only in benchmarks/compare.
import { $ } from "bun";
import { readFileSync } from "node:fs";
import {
  cleanRun,
  describeMachine,
  mergeBenchResults,
  median,
  qualityLog,
  quantile,
  REPEATS,
  root,
  round,
  startPostgres,
} from "./lib.ts";

const TOOLS = ["kit", "graphile", "pgboss"] as const;
type Tool = (typeof TOOLS)[number];
const WORKER_COUNTS = [1, 4];
const SLOTS = 8;
const BACKLOG = Number(Bun.env.BENCH_JOBS ?? 20_000);
const RATE = 200;
const SECONDS = 8;
const compareDir = `${root}benchmarks/compare`;

if (!(await Bun.file(`${compareDir}/node_modules/pg-boss/package.json`).exists()))
  await $`bun install`.cwd(compareDir);
const versions = {
  graphileWorker: JSON.parse(
    readFileSync(`${compareDir}/node_modules/graphile-worker/package.json`, "utf8"),
  ).version,
  pgBoss: JSON.parse(readFileSync(`${compareDir}/node_modules/pg-boss/package.json`, "utf8"))
    .version,
};

const database = await startPostgres();
const children: Array<ReturnType<typeof Bun.spawn>> = [];
const admin = new Bun.SQL(database.url, { max: 2 });
const urlFor = (name: string) => database.url.replace(/\/postgres$/, `/${name}`);

const ticks = (pid: number): number => {
  const fields = readFileSync(`/proc/${pid}/stat`, "utf8").split(") ")[1]?.split(" ") ?? [];
  return Number(fields[11]) + Number(fields[12]); // utime + stime, in clock ticks (100 per second)
};

async function freshDatabase(tool: Tool): Promise<string> {
  const name = `cmp_${tool}`;
  await admin.unsafe(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
  await admin.unsafe(`CREATE DATABASE ${name}`);
  const url = urlFor(name);
  await run("setup", tool, url);
  return url;
}

async function run(command: string, tool: Tool, url: string, ...args: (string | number)[]) {
  const child = Bun.spawn(
    ["bun", `${compareDir}/producer.ts`, command, tool, ...args.map(String)],
    {
      env: { ...Bun.env, DATABASE_URL: url },
      stdout: "pipe",
      stderr: "inherit",
    },
  );
  children.push(child);
  const out = await new Response(child.stdout as ReadableStream<Uint8Array>).text();
  if ((await child.exited) !== 0 || !out.includes("DONE"))
    throw new Error(`producer ${command} ${tool} failed: ${out}`);
  return out;
}

interface Worker {
  process: ReturnType<typeof Bun.spawn>;
  reader: ReadableStreamDefaultReader<Uint8Array>;
  text: string;
}
async function startWorkers(tool: Tool, url: string, count: number): Promise<Worker[]> {
  const workers = Array.from({ length: count }, () => {
    const process = Bun.spawn(["bun", `${compareDir}/worker.ts`, tool], {
      env: { ...Bun.env, DATABASE_URL: url, CONCURRENCY: String(SLOTS) },
      stdout: "pipe",
      stderr: "inherit",
    });
    children.push(process);
    return {
      process,
      reader: (process.stdout as ReadableStream<Uint8Array>).getReader(),
      text: "",
    };
  });
  await Promise.all(
    workers.map(async (worker) => {
      while (!worker.text.includes("ready")) {
        const { value, done } = await worker.reader.read();
        if (done) throw new Error(`${tool} worker exited before ready`);
        worker.text += new TextDecoder().decode(value);
      }
    }),
  );
  return workers;
}
async function stopWorkers(workers: Worker[]) {
  return Promise.all(
    workers.map(async (worker) => {
      worker.process.kill("SIGTERM");
      for (;;) {
        const { value, done } = await worker.reader.read();
        if (done) break;
        worker.text += new TextDecoder().decode(value);
      }
      await worker.process.exited;
      const line = worker.text.split("\n").find((entry) => entry.startsWith("RESULT "));
      return JSON.parse((line ?? "RESULT {}").slice(7)) as {
        latencies?: number[];
        processed?: number;
        lastAt?: number;
      };
    }),
  );
}

async function finishedCount(tool: Tool, url: string): Promise<number> {
  const sql = new Bun.SQL(url, { max: 1 });
  try {
    if (tool === "kit")
      return Number(
        (await sql.unsafe("SELECT count(*) AS n FROM jobs WHERE status = 'succeeded'"))[0]?.n,
      );
    if (tool === "graphile")
      return (
        BACKLOG -
        Number((await sql.unsafe("SELECT count(*) AS n FROM graphile_worker._private_jobs"))[0]?.n)
      );
    return Number(
      (await sql.unsafe("SELECT count(*) AS n FROM pgboss.job WHERE state = 'completed'"))[0]?.n,
    );
  } finally {
    await sql.close();
  }
}

async function throughputAndCpu(tool: Tool, processes: number) {
  const url = await freshDatabase(tool);
  const releaseAt = Date.now() + 12_000;
  await run("backlog", tool, url, BACKLOG, releaseAt);
  const workers = await startWorkers(tool, url, processes);
  while (Date.now() < releaseAt) await Bun.sleep(20);
  const pids = workers.map((worker) => worker.process.pid);
  const workerTicks0 = pids.reduce((sum, pid) => sum + ticks(pid), 0);
  const postgres0 = await database.cpuMicros();
  const deadline = Date.now() + 180_000;
  for (;;) {
    if ((await finishedCount(tool, url)) >= BACKLOG) break;
    if (Date.now() > deadline) throw new Error(`${tool}: throughput run timed out`);
    await Bun.sleep(250);
  }
  const workerTicks1 = pids.reduce((sum, pid) => sum + ticks(pid), 0);
  const postgres1 = await database.cpuMicros();
  const results = await stopWorkers(workers);
  const processed = results.reduce((sum, result) => sum + (result.processed ?? 0), 0);
  if (processed !== BACKLOG) throw new Error(`${tool}: ${processed} jobs ran, expected ${BACKLOG}`);
  const lastAt = Math.max(...results.map((result) => result.lastAt ?? 0));
  return {
    jobsPerSecond: BACKLOG / ((lastAt - releaseAt) / 1000),
    workerCpuMsPer1000Jobs: (((workerTicks1 - workerTicks0) * 10) / BACKLOG) * 1000,
    postgresCpuMsPer1000Jobs: ((postgres1 - postgres0) / 1000 / BACKLOG) * 1000,
  };
}

async function latencyAndIdle(tool: Tool, processes: number) {
  const url = await freshDatabase(tool);
  const workers = await startWorkers(tool, url, processes);
  await Bun.sleep(1_500);
  const pids = workers.map((worker) => worker.process.pid);
  const t0 = pids.reduce((sum, pid) => sum + ticks(pid), 0);
  const p0 = await database.cpuMicros();
  await Bun.sleep(8_000); // idle: nothing to do, only the polling backstop and the listeners
  const t1 = pids.reduce((sum, pid) => sum + ticks(pid), 0);
  const p1 = await database.cpuMicros();
  await run("rate", tool, url, RATE, SECONDS);
  await Bun.sleep(3_000); // let every tool finish what was enqueued, including one that wakes by polling
  const results = await stopWorkers(workers);
  const latencies = results.flatMap((result) => result.latencies ?? []);
  if (latencies.length !== RATE * SECONDS)
    throw new Error(`${tool}: latency run lost jobs ${latencies.length}/${RATE * SECONDS}`);
  return {
    p50Ms: quantile(latencies, 0.5),
    p99Ms: quantile(latencies, 0.99),
    idleWorkerCpuPercentOfOneCore: (((t1 - t0) * 10) / 8_000) * 100,
    idlePostgresCpuPercentOfOneCore: ((p1 - p0) / 1000 / 8_000) * 100,
  };
}

async function enqueueRate(tool: Tool) {
  const url = await freshDatabase(tool);
  const out = await run("enqueue", tool, url, 6_000, 8);
  return (JSON.parse(/ENQUEUE (\{.*\})/.exec(out)?.[1] ?? "{}") as { perSecond: number }).perSecond;
}

const rows: Record<string, unknown>[] = [];
try {
  const machine = await describeMachine();
  const startedAt = new Date().toISOString();
  type Sample = Awaited<ReturnType<typeof throughputAndCpu>> &
    Awaited<ReturnType<typeof latencyAndIdle>>;
  const enqueue: Record<string, number> = {};
  // Saved after each group, so a group that never gets a quiet machine does not throw away the complete ones.
  const save = () =>
    mergeBenchResults({
      environment: machine,
      comparison: {
        queue: {
          postgres: database.version,
          versions,
          repeats: REPEATS,
          startedAt,
          backlog: BACKLOG,
          slotsPerProcess: SLOTS,
          latencyRatePerSecond: RATE,
          enqueueProducers: 8,
          quality: qualityLog,
          rows,
          enqueueJobsPerSecond: enqueue,
        },
      },
    });
  for (const processes of WORKER_COUNTS) {
    const samples: Record<Tool, Sample[]> = { kit: [], graphile: [], pgboss: [] };
    // The tools take turns inside each repeat, so whatever drifts on the machine over time hits all of them alike.
    for (let repeat = 0; repeat < REPEATS; repeat++)
      for (const tool of TOOLS) {
        const sample = await cleanRun(`${tool} x${processes}`, async () => ({
          ...(await throughputAndCpu(tool, processes)),
          ...(await latencyAndIdle(tool, processes)),
        }));
        samples[tool].push(sample);
        console.error(
          `${tool} x${processes}: run ${repeat + 1}/${REPEATS}: ${Math.round(sample.jobsPerSecond)} jobs/s, p50 ${sample.p50Ms} ms`,
        );
      }
    for (const tool of TOOLS) {
      const pick = (key: keyof Sample) => median(samples[tool].map((sample) => sample[key]));
      rows.push({
        tool,
        workerProcesses: processes,
        slotsPerProcess: SLOTS,
        jobsPerSecond: Math.round(pick("jobsPerSecond")),
        p50Ms: round(pick("p50Ms"), 1),
        p99Ms: round(pick("p99Ms"), 1),
        workerCpuMsPer1000Jobs: round(pick("workerCpuMsPer1000Jobs"), 0),
        postgresCpuMsPer1000Jobs: round(pick("postgresCpuMsPer1000Jobs"), 0),
        idleWorkerCpuPercentOfOneCore: round(pick("idleWorkerCpuPercentOfOneCore"), 1),
        idlePostgresCpuPercentOfOneCore: round(pick("idlePostgresCpuPercentOfOneCore"), 1),
      });
    }
    save();
  }
  for (const tool of TOOLS) {
    const runs: number[] = [];
    for (let repeat = 0; repeat < REPEATS; repeat++)
      runs.push(await cleanRun(`enqueue ${tool}`, () => enqueueRate(tool)));
    enqueue[tool] = Math.round(median(runs));
  }
  save();
  console.log(JSON.stringify({ rows, enqueue }, null, 2));
} finally {
  for (const child of children) child.kill("SIGKILL");
  await admin.close().catch(() => {});
  await database.stop();
}

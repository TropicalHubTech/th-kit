// Shared helpers of the benchmark scripts: statistics, the machine description, merging a section into docs/bench-latest.json,
// and a throwaway Postgres container.
import { $ } from "bun";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

export const root = new URL("../..", import.meta.url).pathname;
export const benchFile = `${root}docs/bench-latest.json`;
export const REPEATS = Number(Bun.env.BENCH_REPEATS ?? 3);

export const median = (values: readonly number[]): number =>
  [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;

export const quantile = (values: readonly number[], fraction: number): number =>
  [...values].sort((a, b) => a - b)[
    Math.min(values.length - 1, Math.floor(values.length * fraction))
  ] ?? 0;

export const round = (value: number, decimals = 1): number => {
  const scale = 10 ** decimals;
  return Math.round(value * scale) / scale;
};

type Tree = { [key: string]: Tree | number | string | boolean | null | Tree[] };

/** Median of every numeric leaf of several runs of the same shape (non-numeric leaves come from the first run). */
export function medianTree<T>(runs: readonly T[]): T {
  const first = runs[0] as unknown;
  if (typeof first === "number") return median(runs as unknown as number[]) as T;
  if (Array.isArray(first))
    return first.map((_, index) => medianTree(runs.map((run) => (run as unknown[])[index]))) as T;
  if (first && typeof first === "object")
    return Object.fromEntries(
      Object.keys(first).map((key) => [
        key,
        medianTree(runs.map((run) => (run as Record<string, unknown>)[key])),
      ]),
    ) as T;
  return first as T;
}

export async function describeMachine(): Promise<{
  cpu: string;
  threads: number;
  ramGb: number;
  bun: string;
  freeRamMbAtStart: number;
  label: string;
}> {
  const cpu = (await $`grep -m1 "model name" /proc/cpuinfo`.text()).split(":")[1]?.trim() ?? "";
  const meminfo = readFileSync("/proc/meminfo", "utf8");
  const kb = (name: string): number =>
    Number(new RegExp(`${name}:\\s+(\\d+)`).exec(meminfo)?.[1] ?? 0);
  const threads = navigator.hardwareConcurrency;
  return {
    cpu,
    threads,
    ramGb: Math.round(kb("MemTotal") / 1024 / 1024),
    bun: Bun.version,
    freeRamMbAtStart: Math.round(kb("MemAvailable") / 1024),
    label: `${cpu} (${threads} threads), Bun ${Bun.version}`,
  };
}

/**
 * Reads docs/bench-latest.json, sets `sections` and writes it back; every other key is kept. A key in `nested` is merged one level
 * deeper, so a script can publish its section piece by piece and a piece that never got a clean run keeps nothing new.
 */
export function mergeBenchResults(sections: Record<string, unknown>, nested: string[] = []): void {
  if (Bun.env.BENCH_SMOKE) return;
  const current = existsSync(benchFile)
    ? (JSON.parse(readFileSync(benchFile, "utf8")) as Record<string, unknown>)
    : {};
  const next = { ...current, ...sections };
  for (const key of nested)
    next[key] = { ...(current[key] as object), ...(sections[key] as object) };
  writeFileSync(benchFile, `${JSON.stringify(next, null, 2)}\n`);
}

/** Ids of the containers this benchmark started: their processes are not somebody else's load. */
const ownContainers = new Set<string>();

/** Registers a container from what `docker run -d` printed, so the noise detector counts its processes as the benchmark's. */
export const ownContainer = (runOutput: string): void => void ownContainers.add(runOutput.trim());

export interface TestDatabase {
  url: string;
  name: string;
  version: string;
  stop(): Promise<void>;
  /** Cumulative CPU time of the whole container (all Postgres processes), in microseconds. */
  cpuMicros(): Promise<number>;
}

/** Starts a disposable `postgres:17-alpine` and waits until it accepts TCP connections. Always call `stop`. */
export async function startPostgres(extraArgs: string[] = []): Promise<TestDatabase> {
  const name = `th-kit-bench-pg-${process.pid}-${Math.floor(Math.random() * 1e6)}`;
  ownContainer(
    await $`docker run -d --rm --name ${name} -e POSTGRES_PASSWORD=bench -p 127.0.0.1::5432 postgres:17-alpine postgres -c max_connections=500 ${extraArgs}`.text(),
  );
  const stop = async () => void (await $`docker stop ${name}`.quiet().nothrow());
  try {
    for (let attempt = 0; ; attempt++) {
      if (
        (await $`docker exec ${name} pg_isready -U postgres -h 127.0.0.1`.quiet().nothrow())
          .exitCode === 0
      )
        break;
      if (attempt > 60) throw new Error("Postgres did not become ready");
      await Bun.sleep(500);
    }
    const port = (await $`docker port ${name} 5432/tcp`.text())
      .trim()
      .split("\n")[0]
      ?.split(":")
      .pop();
    const url = `postgres://postgres:bench@127.0.0.1:${port}/postgres`;
    const sql = new Bun.SQL(url, { max: 1 });
    const version = String((await sql.unsafe("SHOW server_version"))[0]?.server_version);
    await sql.close();
    return {
      url,
      name,
      version,
      stop,
      cpuMicros: async () => {
        const stat = await $`docker exec ${name} cat /sys/fs/cgroup/cpu.stat`.text();
        return Number(/usage_usec (\d+)/.exec(stat)?.[1] ?? 0);
      },
    };
  } catch (error) {
    await stop();
    throw error;
  }
}

export type { Tree };

export interface RunQuality {
  at: string;
  load1m: number;
  /** Highest total CPU use (percent of one core) of the processes outside the benchmark, sampled during the run. */
  maxOthersCpuPercent: number;
}

/** One record per accepted run, stored in the JSON next to the numbers it belongs to. */
export const qualityLog: RunQuality[] = [];

/**
 * A run is unpublishable when processes outside the benchmark use more than this, in percent of one core: together (about one
 * core of the 12) or any single one of them (half a core: a build, a dev server or a busy browser tab).
 */
const FOREIGN_TOTAL_LIMIT = 100;
const FOREIGN_SINGLE_LIMIT = 50;

const readLoad = (): number => Number(readFileSync("/proc/loadavg", "utf8").split(" ")[0]);

interface Busy {
  pcpu: number;
  line: string;
  own: boolean;
}

function isInOwnContainer(pid: number): boolean {
  try {
    const group = readFileSync(`/proc/${pid}/cgroup`, "utf8");
    return [...ownContainers].some((id) => group.includes(id));
  } catch {
    return false;
  }
}

/** True for this process, everything it spawned, the throwaway containers and the container runtime. */
function isOwn(pid: number, command: string): boolean {
  if (/th-kit-bench|containerd|dockerd|docker-proxy|^top /.test(command)) return true;
  // By container, not by program name: another project's Postgres looks exactly like ours.
  if (isInOwnContainer(pid)) return true;
  for (let current = pid, depth = 0; current > 1 && depth < 12; depth++) {
    if (current === process.pid) return true;
    try {
      const stat = readFileSync(`/proc/${current}/stat`, "utf8");
      current = Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[1]);
    } catch {
      return false;
    }
  }
  return false;
}

async function processes(): Promise<Busy[]> {
  // `top` with two samples: the second one is the CPU use right now (`ps` would give the average since the process started).
  const text = await $`top -b -c -n 2 -d 1 -w 200 -o %CPU`.env({ ...Bun.env, LC_ALL: "C" }).text();
  const lastSample = text.split(/^top - /m).pop() ?? "";
  return lastSample
    .split("\n")
    .filter((line) => /^\s*\d+\s/.test(line))
    .slice(0, 20)
    .map((line) => {
      const columns = line.trim().split(/\s+/);
      const command = columns.slice(11).join(" ");
      return {
        pcpu: Number(columns[8]),
        // Only the program name: the JSON is published, and command lines carry paths, user names and other projects.
        line: `${columns[8]}% ${(columns[11] ?? "")
          .replace(/^\[|\]$/g, "")
          .split("/")
          .pop()}`,
        own: isOwn(Number(columns[0]), command),
      };
    });
}

/** How much of one core the others are using, and whether that spoils a run. */
function foreignLoad(busy: readonly Busy[]): { total: number; top: number; noisy: boolean } {
  const others = busy.filter((entry) => !entry.own).map((entry) => entry.pcpu);
  const total = Math.round(others.reduce((sum, value) => sum + value, 0));
  const top = Math.max(0, ...others);
  return { total, top, noisy: total > FOREIGN_TOTAL_LIMIT || top > FOREIGN_SINGLE_LIMIT };
}

let waitedMs = 0;

/**
 * Runs `run` on a quiet machine and returns its result. It waits until the 1-minute load average is below `maxLoad` and the
 * others are within the limits above, keeps sampling while the run executes, and throws the result away (and tries again) if
 * they got busy. A script that spends `BENCH_QUIET_TIMEOUT_MIN` minutes (10) waiting or discarding gives up: a noisy
 * machine publishes nothing.
 */
export async function cleanRun<T>(
  label: string,
  run: () => Promise<T>,
  maxLoad = Number(Bun.env.BENCH_MAX_LOAD ?? 2.5),
): Promise<T> {
  // BENCH_SMOKE=1 runs a benchmark script end to end to prove it works: no quiet machine needed, and nothing is saved.
  if (Bun.env.BENCH_SMOKE) return run();
  const budgetMs = Number(Bun.env.BENCH_QUIET_TIMEOUT_MIN ?? 10) * 60_000;
  const giveUp = () => {
    if (waitedMs > budgetMs) throw new Error(`${label}: the machine never got quiet enough`);
  };
  for (;;) {
    const waitStarted = Date.now();
    for (;;) {
      const busy = await processes();
      const foreign = foreignLoad(busy).noisy;
      if (readLoad() < maxLoad && !foreign) break;
      // Waiting for the load of our own previous run to decay is normal; only other people's load spends the budget (and a
      // single wait longer than 3 minutes, whatever caused it).
      const ownDecay = !foreign && Date.now() - waitStarted < 3 * 60_000;
      await Bun.sleep(5_000);
      if (!ownDecay) waitedMs += 5_000;
      giveUp();
    }
    const load1m = readLoad();
    let running = true;
    let worst = 0;
    let spoiled = false;
    let noisiest = "";
    const sampler = (async () => {
      do {
        const busy = await processes();
        const foreign = foreignLoad(busy);
        spoiled ||= foreign.noisy;
        if (foreign.total >= worst) {
          worst = foreign.total;
          noisiest = busy.find((entry) => !entry.own)?.line ?? "";
        }
        for (let tick = 0; running && tick < 8; tick++) await Bun.sleep(500);
      } while (running);
    })();
    const started = Date.now();
    let result: T;
    try {
      result = await run();
    } finally {
      running = false;
      await sampler;
    }
    if (!spoiled) {
      qualityLog.push({
        at: new Date(started).toISOString(),
        load1m,
        maxOthersCpuPercent: worst,
      });
      return result;
    }
    console.error(`${label}: run discarded, others used ${worst}% of a core (${noisiest})`);
    waitedMs += Date.now() - started;
    giveUp();
  }
}

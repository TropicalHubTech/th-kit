// `bun run bench`: measures the hub (fan-out to N sockets, p50/p99, memory per socket, before/after a per-socket loop), the AI,
// tools and mail hot paths and the MCP endpoint. Runs serially (server and load generators are separate processes), each
// measurement waits for a quiet machine, and the median of BENCH_REPEATS runs counts. Merges the results into
// docs/bench-latest.json (the sections of `bench:queue`, `bench:workflow` and `bench:compare` are kept) and prints tables.
import {
  cleanRun,
  describeMachine,
  medianTree,
  mergeBenchResults,
  qualityLog,
  round,
} from "./bench/lib.ts";

const SOCKETS = Number(Bun.env.BENCH_SOCKETS ?? 2_000);
const LOADERS = Number(Bun.env.BENCH_LOADERS ?? 4);
const REPEATS = Number(Bun.env.BENCH_REPEATS ?? 3);
const root = new URL("..", import.meta.url).pathname;

async function readUntil(
  stream: ReadableStream<Uint8Array>,
  match: RegExp,
  timeoutMs = 60_000,
): Promise<string> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let text = "";
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const { value, done } = await reader.read();
    if (done) break;
    text += decoder.decode(value);
    const found = match.exec(text);
    if (found) {
      reader.releaseLock();
      return found[0];
    }
  }
  throw new Error(`timed out waiting for ${match}; got: ${text.slice(0, 300)}`);
}

interface ScenarioResult {
  mode: string;
  sockets: number;
  events: number;
  ratePerSecond: number;
  deliveries: number;
  expected: number;
  deliveriesPerSecond: number;
  p50Ms: number;
  p99Ms: number;
  maxMs: number;
  ingestMicrosPerEvent: number;
  bytesPerSocket: number;
}

async function scenario(
  mode: "hub" | "naive",
  sockets: number,
  loaderCount: number,
  events: number,
  rate: number,
): Promise<ScenarioResult> {
  const server = Bun.spawn(["bun", `${root}scripts/bench/hub-server.ts`, mode], {
    stdout: "pipe",
    stderr: "inherit",
  });
  const children: Array<ReturnType<typeof Bun.spawn>> = [server];
  try {
    const port = Number(
      (await readUntil(server.stdout as ReadableStream<Uint8Array>, /PORT (\d+)/)).split(" ")[1],
    );
    const stats = async () =>
      (await (await fetch(`http://127.0.0.1:${port}/stats`)).json()) as {
        rss: number;
        ingestMicros: number;
        ingests: number;
      };
    const before = await stats();
    const perLoader = Math.floor(sockets / loaderCount);
    const loaders = Array.from({ length: loaderCount }, () => {
      const child = Bun.spawn(
        ["bun", `${root}scripts/bench/hub-load.ts`, String(port), String(perLoader), mode],
        { stdin: "pipe", stdout: "pipe", stderr: "inherit" },
      );
      children.push(child);
      return child;
    });
    await Promise.all(
      loaders.map((loader) => readUntil(loader.stdout as ReadableStream<Uint8Array>, /READY/)),
    );
    await Bun.sleep(500);
    const after = await stats();
    await fetch(`http://127.0.0.1:${port}/reset`);
    await fetch(`http://127.0.0.1:${port}/burst?count=${events}&rate=${rate}`);
    await Bun.sleep(1_000);
    const final = await stats();
    const histogram = Array.from({ length: 20_000 }, () => 0);
    let deliveries = 0;
    let spanMs = 0;
    for (const loader of loaders) {
      (loader.stdin as import("bun").FileSink).write("report\n");
      await (loader.stdin as import("bun").FileSink).flush();
      const line = await readUntil(loader.stdout as ReadableStream<Uint8Array>, /\{"phase".*\}/s);
      const result = JSON.parse(line) as { received: number; spanMs: number; histogram: number[] };
      deliveries += result.received;
      spanMs = Math.max(spanMs, result.spanMs);
      result.histogram.forEach(
        (count, bucket) => void (histogram[bucket] = (histogram[bucket] ?? 0) + count),
      );
    }
    const percentile = (fraction: number): number => {
      let seen = 0;
      for (let bucket = 0; bucket < histogram.length; bucket++) {
        seen += histogram[bucket] ?? 0;
        if (seen >= deliveries * fraction) return bucket / 10;
      }
      return 0;
    };
    let max = 0;
    histogram.forEach((count, bucket) => void (count > 0 && (max = bucket / 10)));
    const connected = perLoader * loaderCount;
    return {
      mode,
      sockets: connected,
      events,
      ratePerSecond: rate,
      deliveries,
      expected: connected * events,
      deliveriesPerSecond: Math.round(deliveries / (spanMs / 1000)),
      p50Ms: percentile(0.5),
      p99Ms: percentile(0.99),
      maxMs: max,
      ingestMicrosPerEvent: Math.round((final.ingestMicros / Math.max(1, final.ingests)) * 10) / 10,
      bytesPerSocket: Math.round((after.rss - before.rss) / connected),
    };
  } finally {
    for (const child of children) child.kill();
  }
}

const median = (values: number[]): number =>
  [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;
async function repeated(...args: Parameters<typeof scenario>): Promise<ScenarioResult> {
  const runs: ScenarioResult[] = [];
  for (let run = 0; run < REPEATS; run++) {
    runs.push(await cleanRun(`hub ${args.join(" ")}`, () => scenario(...args)));
  }
  const first = runs[0] as ScenarioResult;
  const pick = (key: keyof ScenarioResult): number =>
    median(runs.map((result) => result[key] as number));
  return {
    ...first,
    deliveries: pick("deliveries"),
    deliveriesPerSecond: pick("deliveriesPerSecond"),
    p50Ms: pick("p50Ms"),
    p99Ms: pick("p99Ms"),
    maxMs: pick("maxMs"),
    ingestMicrosPerEvent: pick("ingestMicrosPerEvent"),
    bytesPerSocket: pick("bytesPerSocket"),
  };
}

const environment = await describeMachine();
const machine = environment.label;
console.log(
  `machine: ${machine}; sockets: ${SOCKETS} in ${LOADERS} load processes; median of ${REPEATS} runs`,
);
const results: ScenarioResult[] = [];
for (const mode of ["naive", "hub"] as const) {
  results.push(await repeated(mode, 20, 1, 300, 100)); // latency floor: few sockets, so the load generator is not the bottleneck
  results.push(await repeated(mode, SOCKETS, LOADERS, 200, 50)); // latency under a steady 50 events/s to many sockets
  results.push(await repeated(mode, SOCKETS, LOADERS, 500, 0)); // throughput: as fast as the server can publish
}

/** Runs a script that prints one JSON object `REPEATS` times and takes the median of every number. */
async function medianOfRuns<T>(script: string): Promise<T> {
  const runs: T[] = [];
  for (let run = 0; run < REPEATS; run++) {
    runs.push(
      await cleanRun(script, async () => {
        return JSON.parse(await Bun.$`bun ${root}scripts/bench/${script}`.text()) as T;
      }),
    );
  }
  return medianTree(runs);
}
// Each part is saved as soon as it is measured, so a part that never gets a quiet machine does not throw the others away.
const save = (sections: Record<string, unknown>) =>
  mergeBenchResults({ machine, environment, sockets: SOCKETS, repeats: REPEATS, ...sections });
const pick = (mode: string, sockets: number, events: number) =>
  results.find(
    (row) => row.mode === mode && row.sockets === sockets && row.events === events,
  ) as ScenarioResult;
const burst = [pick("naive", SOCKETS, 500), pick("hub", SOCKETS, 500)] as const;
const steady = [pick("naive", SOCKETS, 200), pick("hub", SOCKETS, 200)] as const;
const hubSummary = {
  burstThroughputRatio: round(burst[1].deliveriesPerSecond / burst[0].deliveriesPerSecond, 1),
  burstCpuPerEventRatio: Math.round(burst[0].ingestMicrosPerEvent / burst[1].ingestMicrosPerEvent),
  steadyCpuPerEventRatio: Math.round(
    steady[0].ingestMicrosPerEvent / steady[1].ingestMicrosPerEvent,
  ),
  naiveKilobytesPerSocket: round(burst[0].bytesPerSocket / 1000, 1),
  hubKilobytesPerSocket: round(burst[1].bytesPerSocket / 1000, 1),
  burstNaiveCpuMsPerEvent: round(burst[0].ingestMicrosPerEvent / 1000, 1),
  burstHubCpuMicrosPerEvent: round(burst[1].ingestMicrosPerEvent, 1),
};
save({ results, hubSummary, hubQuality: [...qualityLog] });

const ai = await medianOfRuns<Record<string, unknown>>("ai.ts");
save({ ai });
const tools = await medianOfRuns<Record<string, unknown>>("tools.ts");
save({ tools });
const mail = await medianOfRuns<Record<string, unknown>>("mail.ts");
save({ mail });
const mcpRun = await cleanRun("mcp", async () => {
  return JSON.parse(await Bun.$`bun ${root}scripts/bench/mcp.ts`.text()) as Record<string, unknown>;
});
const callCpu = (name: string) =>
  (mcpRun[name] as { serverCpuMicrosPerRequest: number }).serverCpuMicrosPerRequest;
const mcp = {
  ...mcpRun,
  callVersusFloorCpuMicros: round(callCpu("callPublic") - callCpu("floor"), 1),
};
save({ mcp, quality: qualityLog });
console.table(results);
console.log(JSON.stringify({ ai, tools, mail, mcp, hubSummary }, null, 2));

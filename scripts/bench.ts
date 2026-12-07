// `bun run bench`: measures the hub (fan-out to N sockets, p50/p99, memory per socket, before/after a per-socket loop) and the AI
// hot paths. Runs serially: server and load generators are separate processes. Writes docs/bench-latest.json and prints tables.
import { writeFileSync } from "node:fs";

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
  for (let run = 0; run < REPEATS; run++) runs.push(await scenario(...args));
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

const machine = `${(await Bun.$`grep -m1 "model name" /proc/cpuinfo`.text()).split(":")[1]?.trim()} (${navigator.hardwareConcurrency} threads), Bun ${Bun.version}`;
console.log(
  `machine: ${machine}; sockets: ${SOCKETS} in ${LOADERS} load processes; median of ${REPEATS} runs`,
);
const results: ScenarioResult[] = [];
for (const mode of ["naive", "hub"] as const) {
  results.push(await repeated(mode, 20, 1, 300, 100)); // latency floor: few sockets, so the load generator is not the bottleneck
  results.push(await repeated(mode, SOCKETS, LOADERS, 200, 50)); // latency under a steady 50 events/s to many sockets
  results.push(await repeated(mode, SOCKETS, LOADERS, 500, 0)); // throughput: as fast as the server can publish
}
const ai = JSON.parse(await Bun.$`bun ${root}scripts/bench/ai.ts`.text());

writeFileSync(
  `${root}docs/bench-latest.json`,
  JSON.stringify({ machine, sockets: SOCKETS, repeats: REPEATS, results, ai }, null, 2) + "\n",
);
console.table(results);
console.log(JSON.stringify(ai, null, 2));

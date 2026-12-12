// MCP over Bun.serve: requests per second of `tools/call` and `tools/list`, anonymous and with an authentication hook, against a
// hand-written floor handler on the same server and load. Server and load generators are separate processes. Prints one JSON object.
import { median, round } from "./lib.ts";

const root = new URL("../..", import.meta.url).pathname;
const SECONDS = Number(Bun.env.BENCH_MCP_SECONDS ?? 5);
const LOADERS = 2;
const CONCURRENCY = 32; // per load process

interface Scenario {
  name: string;
  mode: "floor" | "open" | "auth";
  method: string;
  tool: string;
  token: string;
}
const scenarios: Scenario[] = [
  { name: "floor", mode: "floor", method: "tools/call", tool: "echo", token: "none" },
  { name: "callPublic", mode: "open", method: "tools/call", tool: "echo", token: "none" },
  {
    name: "callAuthenticated",
    mode: "auth",
    method: "tools/call",
    tool: "who_am_i",
    token: "bench-token",
  },
  { name: "listPublic", mode: "open", method: "tools/list", tool: "", token: "none" },
  { name: "listAuthenticated", mode: "auth", method: "tools/list", tool: "", token: "bench-token" },
];

async function readLine(stream: ReadableStream<Uint8Array>, pattern: RegExp): Promise<string> {
  const reader = stream.getReader();
  let text = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) throw new Error(`stream ended before ${pattern}`);
    text += new TextDecoder().decode(value);
    const found = pattern.exec(text);
    if (found) {
      reader.releaseLock();
      return found[0];
    }
  }
}

async function run(scenario: Scenario) {
  const server = Bun.spawn(["bun", `${root}scripts/bench/mcp-server.ts`, scenario.mode], {
    stdout: "pipe",
    stderr: "inherit",
  });
  try {
    const port = (await readLine(server.stdout as ReadableStream<Uint8Array>, /PORT (\d+)/)).split(
      " ",
    )[1];
    const base = `http://127.0.0.1:${port}`;
    const stats = async () =>
      (await (await fetch(`${base}/stats`)).json()) as { cpuMicros: number; rss: number };
    const before = await stats();
    const loaders = Array.from({ length: LOADERS }, () =>
      Bun.spawn(
        [
          "bun",
          `${root}scripts/bench/mcp-load.ts`,
          `${base}/mcp`,
          String(CONCURRENCY),
          String(SECONDS),
          scenario.method,
          scenario.token,
          scenario.tool,
        ],
        { stdout: "pipe", stderr: "inherit" },
      ),
    );
    const outputs = await Promise.all(
      loaders.map(async (loader) => {
        const text = await new Response(loader.stdout as ReadableStream<Uint8Array>).text();
        return JSON.parse(text) as {
          count: number;
          failures: number;
          spanMs: number;
          p50Ms: number;
          p99Ms: number;
        };
      }),
    );
    const after = await stats();
    const failures = outputs.reduce((sum, output) => sum + output.failures, 0);
    if (failures > 0) throw new Error(`${scenario.name}: ${failures} failed requests`);
    const total = outputs.reduce((sum, output) => sum + output.count, 0);
    const span = Math.max(...outputs.map((output) => output.spanMs)) / 1000;
    // The server also answers the warm-up second, so the CPU per request divides by every request it handled in the window.
    return {
      requestsPerSecond: Math.round(total / span),
      p50Ms: Math.max(...outputs.map((output) => output.p50Ms)),
      p99Ms: Math.max(...outputs.map((output) => output.p99Ms)),
      serverCpuMicrosPerRequest: round((after.cpuMicros - before.cpuMicros) / (total + 1), 1),
    };
  } finally {
    server.kill();
  }
}

const rows: Record<string, ReturnType<typeof run> extends Promise<infer R> ? R[] : never> = {};
for (const scenario of scenarios) rows[scenario.name] = [];
const repeats = Number(Bun.env.BENCH_REPEATS ?? 3);
for (let repeat = 0; repeat < repeats; repeat++)
  for (const scenario of scenarios) rows[scenario.name]?.push(await run(scenario));

const result: Record<string, unknown> = {
  loadProcesses: LOADERS,
  connectionsPerProcess: CONCURRENCY,
  secondsPerRun: SECONDS,
};
for (const scenario of scenarios) {
  const runs = rows[scenario.name] ?? [];
  result[scenario.name] = {
    requestsPerSecond: median(runs.map((entry) => entry.requestsPerSecond)),
    p50Ms: median(runs.map((entry) => entry.p50Ms)),
    p99Ms: median(runs.map((entry) => entry.p99Ms)),
    serverCpuMicrosPerRequest: median(runs.map((entry) => entry.serverCpuMicrosPerRequest)),
  };
}
console.log(JSON.stringify(result));

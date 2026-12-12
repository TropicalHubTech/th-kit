// A load process for the kit-mcp benchmark: `concurrency` loops send the same JSON-RPC request over keep-alive connections for
// `seconds` (after a 1 s warm-up) and print the count and latency percentiles as one JSON line.
import { META_VERSION, MODERN_VERSION } from "../../packages/kit-mcp/src/protocol.ts";

const [url, concurrencyText, secondsText, method, token, toolName] = process.argv.slice(2) as [
  string,
  string,
  string,
  string,
  string,
  string,
];
const params: Record<string, unknown> = { _meta: { [META_VERSION]: MODERN_VERSION } };
if (method === "tools/call") {
  params.name = toolName;
  params.arguments = toolName === "echo" ? { text: "hello" } : {};
}
const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method, params });
const headers: Record<string, string> = {
  "content-type": "application/json",
  accept: "application/json, text/event-stream",
  "mcp-protocol-version": MODERN_VERSION,
  "mcp-method": method,
  ...(method === "tools/call" ? { "mcp-name": toolName } : {}),
  ...(token !== "none" ? { authorization: `Bearer ${token}` } : {}),
};

const histogram = Array.from({ length: 20_000 }, () => 0); // 0.1 ms buckets
let count = 0;
let failures = 0;
const warmUntil = performance.now() + 1_000;
const stopAt = warmUntil + Number(secondsText) * 1_000;
let measuredFrom = 0;

async function loop(): Promise<void> {
  while (performance.now() < stopAt) {
    const started = performance.now();
    const response = await fetch(url, { method: "POST", headers, body });
    const text = await response.text();
    const ended = performance.now();
    if (started < warmUntil) continue;
    if (measuredFrom === 0) measuredFrom = started;
    if (response.status !== 200 || text.includes('"error"')) failures += 1;
    count += 1;
    const bucket = Math.min(histogram.length - 1, Math.floor((ended - started) * 10));
    histogram[bucket] = (histogram[bucket] ?? 0) + 1;
  }
}
await Promise.all(Array.from({ length: Number(concurrencyText) }, loop));
const spanMs = performance.now() - measuredFrom;
const percentile = (fraction: number): number => {
  let seen = 0;
  for (let bucket = 0; bucket < histogram.length; bucket++) {
    seen += histogram[bucket] ?? 0;
    if (seen >= count * fraction) return bucket / 10;
  }
  return 0;
};
console.log(
  JSON.stringify({ count, failures, spanMs, p50Ms: percentile(0.5), p99Ms: percentile(0.99) }),
);

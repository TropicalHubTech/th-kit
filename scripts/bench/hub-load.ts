// Load generator (a subprocess of scripts/bench.ts): opens N sockets, subscribes them all, waits for the go signal (the
// orchestrator hits /burst), and records receipt latency of each event (receipt time minus the sentAt the server stamped; both
// processes share one machine clock) in 0.1 ms buckets.
export {};
const [, , portText, socketsText, phase] = process.argv;
const port = Number(portText);
const sockets = Number(socketsText);
const BUCKETS = 20_000; // 0.1 ms each: up to 2 s
const histogram = new Int32Array(BUCKETS);
let received = 0;
let firstAt = 0;
let lastAt = 0;
let ready = 0;

const opened: WebSocket[] = [];
await new Promise<void>((resolve) => {
  for (let index = 0; index < sockets; index++) {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/realtime`);
    ws.onopen = () => ws.send(JSON.stringify({ type: "subscribe", channel: "bench:1" }));
    ws.onmessage = (event) => {
      const text = String(event.data);
      if (text.startsWith('{"type":"subscribed"')) {
        if (++ready === sockets) resolve();
        return;
      }
      if (!text.startsWith('{"type":"event"')) return;
      const now = performance.timeOrigin + performance.now();
      const sentAt = Number(/"sentAt":([\d.]+)/.exec(text)?.[1] ?? now);
      const bucket = Math.min(BUCKETS - 1, Math.max(0, Math.round((now - sentAt) * 10)));
      histogram[bucket] = (histogram[bucket] ?? 0) + 1;
      if (received === 0) firstAt = performance.now();
      received += 1;
      lastAt = performance.now();
    };
    opened.push(ws);
  }
});
console.log("READY");

// Wait for the orchestrator's "report" line on stdin, then print the result.
for await (const line of console) {
  if (line.trim() === "report") break;
}
console.log(
  JSON.stringify({ phase, received, spanMs: lastAt - firstAt, histogram: Array.from(histogram) }),
);
for (const ws of opened) ws.close();
process.exit(0);

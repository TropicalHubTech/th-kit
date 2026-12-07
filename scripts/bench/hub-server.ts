// Benchmark server (a subprocess of scripts/bench.ts). Modes: `hub` (the kit hub: native pub/sub fan-out) and `naive` (a loop that
// serialises and sends per socket, the way a straightforward hub does, kept here as the "before" baseline).
import type { ServerWebSocket } from "bun";
import {
  createChannelRegistry,
  createMemoryOutbox,
  createRealtimeHub,
  defineChannel,
  type ConnectionData,
} from "../../packages/kit-realtime/src/index.ts";
import { defineChannelFormat } from "../../packages/kit-realtime/src/protocol.ts";

const mode = process.argv[2] === "naive" ? "naive" : "hub";
const CHANNEL = "bench:1";
const format = defineChannelFormat<{ tick: { sentAt: number; n: number } }>({
  kind: "bench",
  prefix: "bench:",
  key: "id",
  events: ["tick"],
});
const outbox = createMemoryOutbox();
const hub = createRealtimeHub({
  outbox,
  channels: createChannelRegistry([defineChannel(format, { by: "public" })]),
  allowedOrigins: [],
  limits: {
    maxConnections: 100_000,
    maxConnectionsPerIp: 100_000,
    messageBurst: 1_000,
    backpressureBytes: 64 * 1024 * 1024,
  },
  sweepMs: 3_600_000,
  tickMs: 3_600_000,
});

const naiveSockets = new Set<ServerWebSocket<unknown>>();
let nextId = 1;
let ingestMicros = 0;
let ingests = 0;

function emit(n: number): void {
  const payload = { sentAt: performance.timeOrigin + performance.now(), n };
  const started = performance.now();
  if (mode === "hub") {
    hub.ingest({
      id: String(nextId++),
      channel: CHANNEL,
      event: "tick",
      payload,
      createdAt: new Date().toISOString(),
    });
  } else {
    const row = {
      id: String(nextId++),
      channel: CHANNEL,
      event: "tick",
      payload,
      at: new Date().toISOString(),
    };
    for (const ws of naiveSockets) ws.send(JSON.stringify({ type: "event", ...row }));
  }
  ingestMicros += (performance.now() - started) * 1000;
  ingests += 1;
}

const server = Bun.serve<ConnectionData | unknown>({
  port: 0,
  hostname: "127.0.0.1",
  idleTimeout: 255,
  async fetch(request, bunServer) {
    const url = new URL(request.url);
    if (url.pathname === "/stats") {
      Bun.gc(true);
      return Response.json({ rss: process.memoryUsage().rss, ingestMicros, ingests });
    }
    if (url.pathname === "/reset") {
      ingestMicros = 0;
      ingests = 0;
      return new Response("ok");
    }
    if (url.pathname === "/burst") {
      // `rate` events per second for `count` events; rate=0 means as fast as the loop allows.
      const count = Number(url.searchParams.get("count"));
      const rate = Number(url.searchParams.get("rate"));
      for (let index = 0; index < count; index++) {
        emit(index);
        if (rate > 0) await Bun.sleep(1000 / rate);
        else if (index % 20 === 19) await Bun.sleep(0);
      }
      return new Response("done");
    }
    if (mode === "hub") {
      const upgraded = await hub.upgrade(request, bunServer as never);
      return upgraded === null ? new Response("ok") : upgraded;
    }
    return bunServer.upgrade(request, { data: {} })
      ? undefined
      : new Response("no", { status: 400 });
  },
  websocket:
    mode === "hub"
      ? (hub.websocket as never)
      : {
          open(ws) {
            naiveSockets.add(ws);
            ws.send(JSON.stringify({ type: "hello", heartbeatSeconds: 20, authenticated: false }));
          },
          message(ws) {
            ws.send(
              JSON.stringify({ type: "subscribed", channel: CHANNEL, cursor: "0", resync: true }),
            );
          },
          close(ws) {
            naiveSockets.delete(ws);
          },
          perMessageDeflate: false,
        },
});
await hub.start(server as never);
console.log(`PORT ${server.port}`);

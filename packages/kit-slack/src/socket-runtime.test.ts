// The runner against a real WebSocket of the runtime (a server on the loopback, never Slack): connecting, a close with no code, a
// connection that fails to open, a ping that keeps a quiet link, and a stop. They hold on every Bun the kit supports, whose
// WebSocket client differs in when `close()` takes effect, which code a close carries and what a failed connection fires.
import { afterEach, describe, expect, test } from "bun:test";
import { createSocketRunner, createDefaultSocket, type SocketRunner } from "./socket.ts";
import { createFakeSlack } from "./testing.ts";
import { createTransport } from "./transport.ts";

const tick = (ms = 0) => new Promise<void>((resolve) => setTimeout(resolve, ms));
async function until(condition: () => boolean, ms = 5000) {
  const end = Date.now() + ms;
  while (!condition() && Date.now() < end) await tick(5);
}

type ServerSocket = import("bun").ServerWebSocket<unknown>;

const cleanups: (() => void | Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

/** A loopback Socket Mode server: says hello, and keeps what it sees so the test can act on it. */
function startServer(options: { hello?: boolean; port?: number } = {}) {
  const sockets: ServerSocket[] = [];
  const closed: number[] = [];
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: options.port ?? 0,
    websocket: {
      sendPings: false,
      open(socket) {
        sockets.push(socket);
        if (options.hello !== false)
          socket.send(JSON.stringify({ type: "hello", num_connections: sockets.length }));
      },
      message() {},
      close(socket) {
        sockets.splice(sockets.indexOf(socket), 1);
        closed.push(1);
      },
    },
    fetch(request, serving) {
      return serving.upgrade(request) ? undefined : new Response("no", { status: 400 });
    },
  });
  cleanups.push(() => void server.stop(true));
  return { server, sockets, closed, url: `ws://127.0.0.1:${server.port}` };
}

function rig(url: () => string, extra: Record<string, unknown> = {}) {
  const app = { appId: "A1", teamId: "T1", clientId: "c", clientSecret: "s", appToken: "xapp-1" };
  const fake = createFakeSlack({ apps: [app] });
  const transport = createTransport({
    fetch: fake.fetch,
    now: fake.now,
    sleep: async (ms) => fake.advance(ms),
  });
  const gaps: { from: number | null; to: number }[] = [];
  const created: number[] = [];
  const runner: SocketRunner = createSocketRunner({
    app,
    transport,
    random: () => 0,
    stableAfterMs: 0,
    accept: async () => true,
    createSocket: () => (created.push(1), createDefaultSocket(url())),
    onGap: (gap: { from: number | null; to: number }) => void gaps.push(gap),
    watchdogIntervalMs: 5,
    helloTimeoutMs: 2000,
    ...extra,
  } as Parameters<typeof createSocketRunner>[0]);
  cleanups.push(() => runner.stop());
  return { fake, runner, gaps, created };
}

describe("the runner on the runtime's own WebSocket", () => {
  test("it connects, and a stop closes the socket and nothing reconnects afterwards", async () => {
    const loop = startServer();
    const { runner, created } = rig(() => loop.url);
    await runner.start();
    expect(runner.status()).toMatchObject({ state: "ready", connections: 1 });
    await runner.stop();
    await until(() => loop.sockets.length === 0);
    expect(loop.sockets).toHaveLength(0);
    await tick(100);
    expect(created).toHaveLength(1);
    expect(runner.status()).toMatchObject({ state: "stopped", connections: 0 });
  });

  test("a server that closes the link with no code is replaced by a new connection, and the gap is reported", async () => {
    const loop = startServer();
    const { runner, gaps } = rig(() => loop.url);
    await runner.start();
    loop.sockets[0]?.close();
    await until(() => gaps.length === 1);
    expect(gaps).toHaveLength(1);
    await until(() => loop.sockets.length === 1);
    expect(loop.sockets).toHaveLength(1);
    expect(runner.status()).toMatchObject({ state: "ready", connections: 1 });
    await runner.stop();
  });

  test("a connection that fails to open is tried again until the server is there, and one failure counts once", async () => {
    const probe = startServer();
    const port = probe.server.port as number;
    await probe.server.stop(true);
    const { runner, created } = rig(() => `ws://127.0.0.1:${port}`);
    const starting = runner.start();
    await starting;
    // Nobody listens: the first attempt failed (an error, then a close), and the runner keeps trying in the background.
    expect(runner.status().state).not.toBe("ready");
    await until(() => created.length >= 3);
    expect(created.length).toBeGreaterThanOrEqual(3);
    const later = startServer({ port });
    await until(() => runner.status().state === "ready");
    expect(runner.status()).toMatchObject({ state: "ready", connections: 1 });
    expect(later.sockets).toHaveLength(1);
    await runner.stop();
  });

  test("a stop that comes while the socket still waits for hello leaves nothing open and nothing reconnecting", async () => {
    const loop = startServer({ hello: false });
    const { runner, created } = rig(() => loop.url, { helloTimeoutMs: 400 });
    const starting = runner.start();
    await until(() => loop.sockets.length === 1);
    await runner.stop();
    await starting;
    await until(() => loop.sockets.length === 0);
    await tick(450);
    expect(loop.sockets).toHaveLength(0);
    expect(created).toHaveLength(1);
    expect(runner.status().state).toBe("stopped");
  });

  test("a ping from the server keeps a quiet link, and silence replaces it", async () => {
    const loop = startServer();
    const { runner, fake, gaps } = rig(() => loop.url, { silenceTimeoutMs: 30_000 });
    await runner.start();
    fake.advance(20_000);
    loop.sockets[0]?.ping();
    await tick(50);
    fake.advance(20_000);
    await tick(50);
    expect(gaps).toEqual([]);
    expect(loop.sockets).toHaveLength(1);
    // No ping and no frame for longer than the limit: the link is taken for dead and replaced.
    fake.advance(35_000);
    await until(() => gaps.length === 1);
    expect(gaps).toHaveLength(1);
    await until(() => loop.sockets.length === 1 && runner.status().state === "ready");
    expect(runner.status()).toMatchObject({ state: "ready", connections: 1 });
    await runner.stop();
  });
});

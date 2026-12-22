import { afterAll, describe, expect, test } from "bun:test";
import { createChannelRegistry, defineChannel } from "./channels.ts";
import { createRealtimeHub, type ConnectionData } from "./hub.ts";
import { appendEvent, createPostgresOutbox, fromBunSql, sqlCheck } from "./postgres.ts";
import { defineChannelFormat } from "./protocol.ts";
import { runOutboxConformance } from "./testing.ts";

const url = Bun.env.TEST_DATABASE_URL;
const sql = url ? new Bun.SQL(url) : undefined;
const client = sql ? fromBunSql(sql) : undefined;
afterAll(() => sql?.close());

async function fresh() {
  if (!sql || !client) throw new Error("no database");
  await sql.unsafe(await Bun.file(new URL("../sql/realtime-outbox.sql", import.meta.url)).text());
  await sql.unsafe("TRUNCATE realtime_events RESTART IDENTITY");
  return createPostgresOutbox(client);
}

runOutboxConformance("postgres", fresh, !url);

describe.skipIf(!url)("hub on the Postgres outbox", () => {
  test("an event whose payload is a plain text is stored, and does not stop the reading of the others", async () => {
    const outbox = await fresh();
    const text = await outbox.append({ channel: "a:1", event: "said", payload: "hello" });
    const next = await outbox.append({ channel: "a:1", event: "said", payload: { n: 1 } });
    expect(text.payload).toBe("hello");
    expect((await outbox.readRecent(60)).map(({ id, payload }) => ({ id, payload }))).toEqual([
      { id: text.id, payload: "hello" },
      { id: next.id, payload: { n: 1 } },
    ]);
  });

  test("a row committed in a transaction reaches the socket through LISTEN/NOTIFY alone, and a rolled-back one never does", async () => {
    const outbox = await fresh();
    const format = defineChannelFormat<{ "thing.changed": { n: number } }>({
      kind: "thing",
      prefix: "thing:",
      key: "id",
      events: ["thing.changed"],
    });
    await sql?.unsafe("CREATE TABLE IF NOT EXISTS things (id int PRIMARY KEY)");
    await sql?.unsafe("INSERT INTO things VALUES (5) ON CONFLICT DO NOTHING");
    const registry = createChannelRegistry([
      defineChannel(format, {
        by: "token",
        exists: sqlCheck(client as never, "SELECT 1 FROM things WHERE id = $1::int"),
      }),
    ]);
    // The sweep is parked far away: only the push path can deliver within this test.
    const hub = createRealtimeHub({
      outbox,
      channels: registry,
      allowedOrigins: [],
      sweepMs: 60_000,
    });
    const server = Bun.serve<ConnectionData>({
      port: 0,
      hostname: "127.0.0.1",
      async fetch(request, bunServer) {
        const upgraded = await hub.upgrade(request, bunServer);
        return upgraded === null ? new Response("ok") : upgraded;
      },
      websocket: hub.websocket,
    });
    await hub.start(server);
    const socket = new WebSocket(`ws://127.0.0.1:${server.port}/realtime`);
    const frames: Record<string, unknown>[] = [];
    socket.onmessage = (event) => frames.push(JSON.parse(String(event.data)));
    await new Promise((resolve) => (socket.onopen = resolve));
    // Token shape needs 20+ chars, so this channel uses the id shape and the `exists` check above (key 5 exists, 6 does not).
    socket.send(JSON.stringify({ type: "subscribe", channel: "thing:5" }));
    for (
      let attempt = 0;
      attempt < 100 && !frames.some((frame) => frame.type === "subscribed");
      attempt++
    )
      await Bun.sleep(10);
    await sql?.begin(async (tx) => {
      await appendEvent(
        { query: async (text, params) => (await tx.unsafe(text, params as never[])) as never },
        { channel: "thing:5", event: "thing.changed", payload: { n: 1 } },
      );
      // Its id is already taken, and nobody may be told to go on from it before the commit.
      const { latest, newest } = await outbox.position();
      expect(BigInt(latest)).toBeGreaterThan(BigInt(newest ?? 0));
    });
    await sql
      ?.begin(async (tx) => {
        await appendEvent(
          { query: async (text, params) => (await tx.unsafe(text, params as never[])) as never },
          { channel: "thing:5", event: "thing.changed", payload: { n: 2 } },
        );
        throw new Error("rollback");
      })
      .catch(() => undefined);
    for (
      let attempt = 0;
      attempt < 100 && !frames.some((frame) => frame.type === "event");
      attempt++
    )
      await Bun.sleep(10);
    await Bun.sleep(100);
    const events = frames.filter((frame) => frame.type === "event");
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ channel: "thing:5", payload: { n: 1 } });
    socket.close();
    await hub.stop();
    await server.stop(true);
  });
});

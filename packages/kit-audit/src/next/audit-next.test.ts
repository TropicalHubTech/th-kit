import { describe, expect, it } from "bun:test";
import { createCollectingTransport, createFakeClock } from "../core/testing.ts";
import { createServerAudit } from "../node/index.ts";
import { createAuditRouteHandler, withServerAudit } from "./index.ts";
import { createAuditInstrumentation } from "./instrumentation.ts";

const batch = {
  sessionId: "sess-abc123",
  sentAt: 1,
  openedAt: 1,
  userId: "1",
  version: "0",
  screen: "",
  events: [{ n: 1, at: 1, kind: "info", text: "x" }],
};
const post = (body: string) => new Request("http://localhost/api/audit", { method: "POST", body });

describe("createAuditRouteHandler", () => {
  it("writes a valid batch through the transport (also as text/plain)", async () => {
    const transport = createCollectingTransport();
    const handler = createAuditRouteHandler({ transport });
    const response = await handler(post(JSON.stringify(batch)));
    expect(response.status).toBe(200);
    expect(transport.batches).toHaveLength(1);
  });

  it("refuses a body declared too big without reading it", async () => {
    let wasRead = false;
    const handler = createAuditRouteHandler({
      transport: createCollectingTransport(),
      maxBodyCharacters: 50,
    });
    const response = await handler({
      headers: new Headers({ "content-length": "151" }),
      text: async () => {
        wasRead = true;
        return "{}";
      },
    });
    expect([response.status, wasRead]).toEqual([413, false]);
  });

  it("answers 400 for a body that is not a batch and 413 for a huge one", async () => {
    const handler = createAuditRouteHandler({
      transport: createCollectingTransport(),
      maxBodyCharacters: 50,
    });
    expect((await handler(post("not json"))).status).toBe(400);
    expect((await handler(post('{"sessionId":"a","events":[1]}'))).status).toBe(400);
    expect((await handler(post(JSON.stringify(batch)))).status).toBe(413);
  });

  it("maps the transport result to a status and never throws", async () => {
    const answer = (result: object) =>
      createAuditRouteHandler({
        transport: { send: async () => result as never },
      })(post(JSON.stringify(batch)));
    expect((await answer({ ok: false, retry: true })).status).toBe(503);
    expect((await answer({ ok: false, retry: false, fatal: true })).status).toBe(404);
    expect((await answer({ ok: false, retry: false })).status).toBe(422);
    const throwing = createAuditRouteHandler({
      transport: () => {
        throw new Error("boom");
      },
    });
    expect((await throwing(post(JSON.stringify(batch)))).status).toBe(500);
    const unknown = createAuditRouteHandler({ transport: () => null });
    expect((await unknown(post(JSON.stringify(batch)))).status).toBe(404);
  });
});

describe("withServerAudit", () => {
  it("records the wrapped route under the sibling session and keeps the response", async () => {
    const clock = createFakeClock();
    const transport = createCollectingTransport();
    const serverAudit = createServerAudit({
      ...clock,
      version: "1",
      resolveTransport: () => transport,
    });
    const route = withServerAudit(serverAudit, async () => new Response("no", { status: 500 }));
    const response = await route(
      new Request("http://localhost/api/things", {
        method: "POST",
        headers: { "x-audit-session": "sess-abc123" },
      }),
      {},
    );
    expect(response.status).toBe(500);
    serverAudit.close();
    await clock.advance(0);
    expect(transport.batches[0]?.sessionId).toBe("sess-abc123-srv");
    expect(transport.batches[0]?.events[0]?.text).toContain("/api/things");
  });

  it("passes through without the session header and rethrows route errors", async () => {
    const transport = createCollectingTransport();
    const serverAudit = createServerAudit({
      version: "1",
      resolveTransport: () => transport,
    });
    const ok = withServerAudit(serverAudit, () => new Response("ok"));
    expect((await ok(new Request("http://localhost/a"), {})).status).toBe(200);
    expect(serverAudit.sessions).toBe(0);
    const broken = withServerAudit(serverAudit, () => {
      throw new Error("route failed");
    });
    await expect(broken(new Request("http://localhost/a"), {})).rejects.toThrow("route failed");
  });
});

describe("createAuditInstrumentation", () => {
  it("hooks outgoing fetch only on the Node runtime", () => {
    const run = (runtime: string | undefined) => {
      const { register } = createAuditInstrumentation({
        version: "1",
        resolveTransport: () => null,
        runtime,
      });
      const before = globalThis.fetch;
      register();
      const hooked = globalThis.fetch !== before;
      globalThis.fetch = before;
      return hooked;
    };
    expect(run("nodejs")).toBe(true);
    expect(run("edge")).toBe(false);
  });
});

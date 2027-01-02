import { describe, expect, test } from "bun:test";
import { createToolRegistry, defineTool, ToolRefusal } from "@tropicalhub/kit-tools";
import { createMcpClient } from "./client.ts";
import { clientInfoOfSession } from "./index.ts";
import { createMcpServer, type McpServerOptions } from "./server.ts";
import { createMcpTestClient } from "./testing.ts";
import { MODERN_VERSION } from "./protocol.ts";

const URL_OF_SERVER = "http://localhost/mcp";

const probe = defineTool<Record<string, never>, { ok: boolean }>({
  name: "probe_call",
  title: "Probe",
  description: "Answers.",
  access: "public",
  annotations: { readOnlyHint: true },
  inputSchema: { type: "object", additionalProperties: false },
  outputSchema: { type: "object", required: ["ok"], properties: { ok: { type: "boolean" } } },
  execute: async () => ({ ok: true }),
});

/** A server that remembers what `createContext` was told about the client. */
function build(options: Partial<McpServerOptions> = {}) {
  const seen: unknown[] = [];
  const server = createMcpServer({
    name: "callers",
    version: "1.0.0",
    registry: createToolRegistry([probe]),
    createContext: ({ principal }, _request, call) => {
      seen.push(call.client);
      return { principal };
    },
    ...options,
  });
  const send = (request: Request) => server.fetch(request);
  const post = (message: Record<string, unknown>, headers: Record<string, string> = {}) =>
    server.fetch(
      new Request(URL_OF_SERVER, {
        method: "POST",
        headers,
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, ...message }),
      }),
    );
  return { server, send, post, seen };
}

const call = { method: "tools/call", params: { name: "probe_call", arguments: {} } };
const initialize = (clientInfo?: unknown) => ({
  method: "initialize",
  params: {
    protocolVersion: "2025-11-25",
    capabilities: {},
    ...(clientInfo === undefined ? {} : { clientInfo }),
  },
});

describe("who is talking", () => {
  test("revision 2026-07-28 names the client on every request, and the tool context is told", async () => {
    const { send, seen } = build();
    const client = createMcpTestClient(send, {
      url: URL_OF_SERVER,
      clientInfo: { name: "some-assistant", version: "2.1.0", title: "Some Assistant" },
    });
    await client.tool("probe_call");
    expect(seen).toEqual([{ name: "some-assistant", version: "2.1.0", title: "Some Assistant" }]);
  });
  test("an earlier revision names it once, and the session id brings the name back", async () => {
    const { post, seen } = build();
    const started = await post(initialize({ name: "old-assistant", version: "1" }));
    const session = started.headers.get("mcp-session-id") as string;
    expect(session).toMatch(/^[\x21-\x7e]+$/);
    // Another process of the same application answers the next request: nothing was kept.
    const other = build();
    await other.post(call, { "mcp-protocol-version": "2025-11-25", "mcp-session-id": session });
    await post(call, { "mcp-protocol-version": "2025-11-25" });
    await post(call, { "mcp-protocol-version": "2025-11-25", "mcp-session-id": "mcp1.a.%%%" });
    await post(call, { "mcp-protocol-version": "2025-11-25", "mcp-session-id": "x".repeat(5_000) });
    expect(other.seen).toEqual([{ name: "old-assistant", version: "1" }]);
    expect(seen).toEqual([undefined, undefined, undefined]);
  });
  test("a route beside the endpoint reads the client from the same header", async () => {
    const { post } = build();
    const started = await post(initialize({ name: "old-assistant", version: "1" }));
    expect(clientInfoOfSession(started.headers.get("mcp-session-id"))).toEqual({
      name: "old-assistant",
      version: "1",
    });
    expect(clientInfoOfSession(null)).toBeUndefined();
    expect(clientInfoOfSession("somebody-else")).toBeUndefined();
  });
  test("two sessions of one client have different ids", async () => {
    const { post } = build();
    const ids = await Promise.all(
      [1, 2].map(async () => (await post(initialize({ name: "a" }))).headers.get("mcp-session-id")),
    );
    expect(ids[0]).not.toBe(ids[1]);
  });
  test("a client that declares nothing gets no session id, and its calls work", async () => {
    const { post, send, seen } = build();
    for (const info of [undefined, {}, { name: "  " }, "text", null])
      expect((await post(initialize(info))).headers.get("mcp-session-id")).toBeNull();
    const result = await createMcpTestClient(send, { url: URL_OF_SERVER }).tool("probe_call");
    expect(result.isError).toBeUndefined();
    expect(seen).toEqual([undefined]);
  });
  test("what a client calls itself is cut and cleaned before it reaches a screen", async () => {
    const { post, seen } = build();
    const name = `a\u202eb\u0007${"😀".repeat(500)}`;
    const session = (
      await post(initialize({ name, version: '"'.repeat(500), title: "\u00e9".repeat(500) }))
    ).headers.get("mcp-session-id") as string;
    expect(session.length).toBeLessThanOrEqual(2_048);
    await post(call, { "mcp-protocol-version": "2025-11-25", "mcp-session-id": session });
    const client = seen[0] as { name: string; version: string; title: string };
    expect(client.name).toBe(`ab${"😀".repeat(98)}`);
    expect(client.version).toHaveLength(100);
    expect(client.title).toHaveLength(100);
  });
  test("the client of the kit names itself", async () => {
    const { send, seen } = build();
    const client = createMcpClient({
      url: URL_OF_SERVER,
      fetch: ((url: string, init: RequestInit) =>
        send(new Request(url, init))) as unknown as typeof fetch,
    });
    await client.callTool("probe_call");
    expect(seen).toEqual([{ name: "tropicalhub-kit-mcp-client", version: "1.0.0" }]);
  });
});

describe("the body comes before the credential is checked", () => {
  const modernHeaders = {
    "mcp-protocol-version": MODERN_VERSION,
    "mcp-method": "tools/call",
    "mcp-name": "probe_call",
    authorization: "Bearer good",
  };
  const bytes = new TextEncoder().encode(
    JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: {
        name: "probe_call",
        arguments: {},
        _meta: { "io.modelcontextprotocol/protocolVersion": MODERN_VERSION },
      },
    }),
  );

  test("access taken back while the body is still arriving refuses the call", async () => {
    let isAllowed = true;
    const { server, seen } = build({
      authenticate: () => (isAllowed ? { principal: "user-1" } : null),
    });
    const body = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          isAllowed = false;
          controller.enqueue(bytes);
          controller.close();
        },
      },
      { highWaterMark: 0 },
    );
    const response = await server.fetch(
      new Request(URL_OF_SERVER, { method: "POST", headers: modernHeaders, body }),
    );
    expect(response.status).toBe(401);
    expect(seen).toEqual([]);
  });
  test("a body sent in small pieces arrives whole, and the hook can read what arrived", async () => {
    let received = "";
    const { server } = build({
      authenticate: (_request, { body }) => {
        received = body;
        return { principal: "user-1" };
      },
      limits: { maxBodyBytes: 100_000 },
    });
    const long = new TextEncoder().encode(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "ping",
        params: { pad: "\u00e9".repeat(9_000) },
      }),
    );
    let at = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.enqueue(long.slice(at, (at += 7)));
        if (at >= long.length) controller.close();
      },
    });
    const response = await server.fetch(new Request(URL_OF_SERVER, { method: "POST", body }));
    expect(response.status).toBe(200);
    expect(received).toBe(new TextDecoder().decode(long));
  });
  test("a caller nobody checked is read no further than the limit", async () => {
    let asked = 0;
    let pieces = 0;
    const { server } = build({
      authenticate: () => {
        asked += 1;
        return null;
      },
      limits: { maxBodyBytes: 1_000 },
    });
    const body = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          pieces += 1;
          controller.enqueue(new Uint8Array(100));
        },
      },
      { highWaterMark: 0 },
    );
    const response = await server.fetch(new Request(URL_OF_SERVER, { method: "POST", body }));
    expect(response.status).toBe(413);
    expect(pieces).toBe(11);
    expect(asked).toBe(0);
  });
});

describe("a refusal of the tool", () => {
  test("reaches the client as a tool error with the words of the tool", async () => {
    const errors: unknown[] = [];
    const server = createMcpServer({
      name: "refusing",
      version: "1.0.0",
      onError: (error) => errors.push(error),
      registry: createToolRegistry([
        {
          ...probe,
          execute: async () => {
            throw new ToolRefusal("This project does not exist.");
          },
        },
      ]),
    });
    const client = createMcpTestClient((request) => server.fetch(request), { url: URL_OF_SERVER });
    expect(await client.tool("probe_call")).toMatchObject({
      isError: true,
      content: [{ type: "text", text: "refused: This project does not exist." }],
    });
    expect(errors).toEqual([]);
  });
});

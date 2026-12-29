import { describe, expect, test } from "bun:test";
import { createToolRegistry, defineTool, runTool } from "@tropicalhub/kit-tools";
import { createMcpClient, McpClientError } from "./client.ts";
import { createMcpServer } from "./server.ts";
import { createFakeMcpClient } from "./testing.ts";

const echo = defineTool<{ text: string }, { text: string }>({
  name: "echo_text",
  title: "Echo text",
  description: "Repeats the text.",
  access: "public",
  annotations: { readOnlyHint: true },
  inputSchema: {
    type: "object",
    additionalProperties: false,
    required: ["text"],
    properties: { text: { type: "string" } },
  },
  outputSchema: {
    type: "object",
    additionalProperties: false,
    required: ["text"],
    properties: { text: { type: "string" } },
  },
  execute: async ({ text }) => ({ text }),
});
const whoami = defineTool<Record<string, never>, { who: string }, { principal: string | null }>({
  name: "who_am_i",
  title: "Who am I",
  description: "Returns the signed-in caller.",
  access: "authenticated",
  annotations: { readOnlyHint: true },
  inputSchema: { type: "object", additionalProperties: false },
  outputSchema: {
    type: "object",
    additionalProperties: false,
    required: ["who"],
    properties: { who: { type: "string" } },
  },
  execute: async (_input, context) => ({ who: context.principal ?? "nobody" }),
});
const broken = defineTool<Record<string, never>, { ok: boolean }>({
  name: "broken_tool",
  title: "Broken tool",
  description: "Always fails.",
  access: "public",
  annotations: { readOnlyHint: true },
  inputSchema: { type: "object", additionalProperties: false },
  outputSchema: {
    type: "object",
    additionalProperties: false,
    required: ["ok"],
    properties: { ok: { type: "boolean" } },
  },
  execute: async () => {
    throw new Error("no database");
  },
});

describe("MCP client: modern server", () => {
  const server = createMcpServer({
    name: "stock-server",
    version: "1.0.0",
    registry: createToolRegistry([echo, whoami, broken]),
    onWarning: () => {},
    onError: () => {},
    authenticate: (request) => {
      const header = request.headers.get("authorization");
      if (header === null) return { principal: null };
      return header === "Bearer good" ? { principal: "user-1" } : null;
    },
  });
  let requests = 0;
  const send = async (input: RequestInfo | URL, init?: RequestInit) => {
    requests += 1;
    return server.fetch(new Request(String(input), init));
  };
  const client = createMcpClient({
    url: "http://localhost/mcp",
    name: "stock",
    headers: { authorization: "Bearer good" },
    fetch: send as typeof fetch,
  });

  test("tools/list is adapted, cached and served with the same policy as a local tool", async () => {
    const tools = await client.tools();
    expect(tools.map((tool) => tool.name)).toEqual(["echo_text", "who_am_i", "broken_tool"]);
    expect(tools[0]).toMatchObject({
      title: "Echo text",
      description: "Repeats the text.",
      access: "authenticated",
      annotations: { readOnlyHint: true },
    });
    expect(tools[0]?.inputSchema).toEqual({
      type: "object",
      additionalProperties: false,
      required: ["text"],
      properties: { text: { type: "string" } },
    });
    const before = requests;
    expect(await client.tools()).toBe(tools); // cached
    expect(requests).toBe(before);
    expect(await client.tools({ fresh: true })).not.toBe(tools);
    expect(requests).toBe(before + 1);
  });

  test("a generated tool calls the remote server through runTool and checks the result", async () => {
    const tools = await client.tools();
    const echoTool = tools.find((tool) => tool.name === "echo_text")!;
    expect(await runTool(echoTool, { text: "hi" }, { principal: "user-1" })).toEqual({
      ok: true,
      output: { text: "hi" },
    });
    expect(await runTool(echoTool, { text: 5 }, { principal: "user-1" })).toEqual({
      ok: false,
      reason: "bad_input",
    });
    expect(await runTool(echoTool, { text: "hi" }, { principal: null })).toEqual({
      ok: false,
      reason: "forbidden",
    });
    const brokenTool = tools.find((tool) => tool.name === "broken_tool")!;
    expect(await runTool(brokenTool, {}, { principal: "user-1" })).toEqual({
      ok: false,
      reason: "failed",
    });
  });

  test("a remote tool error is a typed error on direct calls and the cause never leaks through runTool", async () => {
    await expect(client.callTool("broken_tool")).rejects.toMatchObject({
      kind: "tool_error",
    });
    await expect(client.callTool("nope")).rejects.toMatchObject({ kind: "not_found" });
  });

  test("bad credentials are an auth error", async () => {
    const unauthorized = createMcpClient({
      url: "http://localhost/mcp",
      headers: { authorization: "Bearer wrong" },
      fetch: send as typeof fetch,
    });
    await expect(unauthorized.tools()).rejects.toMatchObject({ kind: "auth" });
  });

  test("a headers function is read at every request, so a rotated token needs no restart", async () => {
    let token = "good";
    let reads = 0;
    const rotating = createMcpClient({
      url: "http://localhost/mcp",
      headers: () => {
        reads += 1;
        return { authorization: `Bearer ${token}` };
      },
      fetch: send as typeof fetch,
    });
    await rotating.tools();
    const before = reads;
    token = "wrong";
    await expect(rotating.tools({ fresh: true })).rejects.toMatchObject({ kind: "auth" });
    expect(reads).toBe(before + 1);
  });
});

describe("MCP client: legacy handshake, session and SSE", () => {
  test("falls back to initialize, keeps the session header and reads an event-stream answer", async () => {
    const seen: { method: string; headers: Record<string, string>; body: any }[] = [];
    const fetchImpl = async (_input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const body = JSON.parse(String(init?.body));
      const headers = Object.fromEntries(
        Object.entries(init?.headers ?? {}).map(([key, value]) => [key.toLowerCase(), value]),
      );
      seen.push({ method: body.method, headers, body });
      if (body.method === "server/discover")
        return new Response(JSON.stringify({ error: "not found" }), { status: 404 });
      if (body.method === "initialize")
        return Response.json(
          {
            jsonrpc: "2.0",
            id: body.id,
            result: {
              protocolVersion: "2025-06-18",
              capabilities: { tools: {} },
              serverInfo: { name: "legacy-server", version: "1.0.0" },
            },
          },
          { headers: { "mcp-session-id": "session-1" } },
        );
      if (body.method === "notifications/initialized") return new Response(null, { status: 202 });
      if (body.method === "tools/list") {
        expect(headers["mcp-protocol-version"]).toBe("2025-06-18");
        expect(headers["mcp-session-id"]).toBe("session-1");
        const response = [
          'data: {"jsonrpc":"2.0","method":"notifications/progress","params":{}}',
          "",
          `data: ${JSON.stringify({
            jsonrpc: "2.0",
            id: body.id,
            result: {
              tools: [
                {
                  name: "legacy_echo",
                  description: "Echoes.",
                  inputSchema: { type: "object", properties: { text: { type: "string" } } },
                },
              ],
            },
          })}`,
          "",
        ].join("\n");
        return new Response(response, { headers: { "content-type": "text/event-stream" } });
      }
      if (body.method === "tools/call") {
        expect(headers["mcp-protocol-version"]).toBe("2025-06-18");
        expect(headers["mcp-session-id"]).toBe("session-1");
        expect(body.params.name).toBe("legacy_echo");
        expect(body.params.arguments).toEqual({ text: "hi" });
        return new Response(
          `data: ${JSON.stringify({
            jsonrpc: "2.0",
            id: body.id,
            result: { content: [{ type: "text", text: '{"echo":"hi"}' }] },
          })}\n\n`,
          { headers: { "content-type": "text/event-stream" } },
        );
      }
      throw new Error(`unexpected method ${body.method}`);
    };
    const client = createMcpClient({
      url: "http://localhost/mcp",
      fetch: fetchImpl as typeof fetch,
    });
    const tools = await client.tools();
    expect(seen[0]?.method).toBe("server/discover");
    expect(seen[1]?.method).toBe("initialize");
    expect(seen[1]?.headers["mcp-protocol-version"]).toBeUndefined();
    expect(seen[2]?.method).toBe("notifications/initialized");
    expect(seen[2]?.body.id).toBeUndefined();
    expect(seen[2]?.headers["mcp-session-id"]).toBe("session-1");
    expect(tools[0]?.name).toBe("legacy_echo");
    expect(tools[0]?.inputSchema).toEqual({
      type: "object",
      additionalProperties: false,
      properties: { text: { type: "string" } },
    });
    expect(await tools[0]!.execute({ text: "hi" }, { principal: null })).toEqual({ echo: "hi" });
  });
});

describe("MCP client: mapping and configuration", () => {
  test("allow, prefix, rename and approve shape the exposed tools and reject bad declarations", async () => {
    const server = createMcpServer({
      name: "stock-server",
      version: "1.0.0",
      registry: createToolRegistry([echo, whoami]),
      onWarning: () => {},
      authenticate: () => ({ principal: "user-1" }),
    });
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) =>
      server.fetch(new Request(String(input), init))) as typeof fetch;
    const mapped = createMcpClient({
      url: "http://localhost/mcp",
      allow: ["echo_text"],
      prefix: "srv_",
      rename: { echo_text: "say_text" },
      access: "public",
      approve: (tool) => (tool.name === "echo_text" ? true : undefined),
      fetch: fetchImpl,
    });
    const tools = await mapped.tools();
    expect(tools).toHaveLength(1);
    expect(tools[0]).toMatchObject({ name: "say_text", access: "public", approve: true });
    expect(await mapped.callTool("echo_text", { text: "hi" })).toEqual({ text: "hi" });
    await expect(mapped.callTool("who_am_i", {})).rejects.toMatchObject({ kind: "configuration" });

    const missing = createMcpClient({
      url: "http://localhost/mcp",
      allow: ["missing_tool"],
      fetch: fetchImpl,
    });
    await expect(missing.tools()).rejects.toThrow("does not list");
    const duplicate = createMcpClient({
      url: "http://localhost/mcp",
      rename: { echo_text: "same", who_am_i: "same" },
      fetch: fetchImpl,
    });
    await expect(duplicate.tools()).rejects.toThrow("both map to");
    expect(() => createMcpClient({ url: "http://example.com/mcp" })).toThrow("https");
    expect(() => createMcpClient({ url: "not a url" })).toThrow(McpClientError);
    expect(() => createMcpClient({ url: "http://localhost/mcp", timeoutMs: 0 })).toThrow(
      "timeoutMs",
    );
  });

  test("a call that times out is a timeout error, and the signal is aborted", async () => {
    let aborted = false;
    const fetchImpl = (_input: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          aborted = true;
          reject(new DOMException("aborted", "AbortError"));
        });
      });
    const client = createMcpClient({
      url: "http://localhost/mcp",
      timeoutMs: 5,
      fetch: fetchImpl as typeof fetch,
    });
    await expect(client.tools()).rejects.toMatchObject({ kind: "timeout" });
    expect(aborted).toBe(true);
  });
});

describe("fake MCP client", () => {
  test("serves declared tools, records calls and can fail the next one", async () => {
    const fake = createFakeMcpClient({
      name: "fake",
      prefix: "fake_",
      tools: [
        {
          name: "lookup",
          description: "Looks up.",
          inputSchema: {
            type: "object",
            properties: { id: { type: "integer" } },
            required: ["id"],
          },
          handler: (input) => ({ found: (input as { id: number }).id === 7 }),
        },
      ],
    });
    const tools = await fake.tools();
    expect(tools.map((tool) => tool.name)).toEqual(["fake_lookup"]);
    expect(await tools[0]!.execute({ id: 7 }, { principal: "u1" })).toEqual({ found: true });
    expect(fake.calls).toEqual([{ name: "lookup", input: { id: 7 } }]);
    expect(await fake.callTool("lookup", { id: 8 })).toEqual({ found: false });
    fake.failNext(new Error("boom"));
    await expect(fake.callTool("lookup", { id: 9 })).rejects.toThrow("boom");
    await expect(fake.callTool("missing")).rejects.toMatchObject({ kind: "not_found" });
  });
});

import { afterAll, describe, expect, test } from "bun:test";
import { createToolRegistry, defineTool, type ToolContext } from "@tropicalhub/kit-tools";
import { protectedResourceMetadata, resourceMetadataUrl } from "./resource-metadata.ts";
import { createMcpServer, serveMcp } from "./server.ts";
import { createMcpTestClient } from "./testing.ts";
import { MODERN_VERSION } from "./protocol.ts";

const echo = defineTool<{ text: string }, { text: string }>({
  name: "echo_text",
  description: "Repeats the text.",
  access: "public",
  inputSchema: {
    type: "object",
    additionalProperties: false,
    required: ["text"],
    properties: { text: { type: "string", maxLength: 8 } },
  },
  outputSchema: { type: "object", required: ["text"], properties: { text: { type: "string" } } },
  execute: async ({ text }) => ({ text }),
});
const whoami = defineTool<Record<string, never>, { who: string }, ToolContext>({
  name: "who_am_i",
  description: "Returns the caller.",
  access: "authenticated",
  inputSchema: { type: "object", additionalProperties: false },
  outputSchema: { type: "object", required: ["who"], properties: { who: { type: "string" } } },
  execute: async (_input, context) => ({ who: context.principal ?? "nobody" }),
});
const slow = defineTool<Record<string, never>, { ok: boolean }>({
  name: "slow_tool",
  description: "Never answers in time.",
  access: "public",
  inputSchema: { type: "object", additionalProperties: false },
  outputSchema: { type: "object" },
  execute: () => new Promise(() => {}),
});

const registry = createToolRegistry([echo, whoami, slow]);
const mcp = serveMcp({
  name: "test-server",
  version: "1.2.3",
  // These fixtures predate titles and hints; presentation.test.ts is where those are proved.
  onWarning: () => {},
  registry,
  authenticate: (request) => {
    const token = request.headers.get("authorization");
    if (token === null) return { principal: null };
    return token === "Bearer good" ? { principal: "user-1" } : null;
  },
  limits: { callsPerMinute: 50, callTimeoutMs: 50, maxBodyBytes: 512 },
});
afterAll(() => mcp.stop());
const anonymous = createMcpTestClient(fetch, { url: mcp.url });
const signedIn = createMcpTestClient(fetch, { url: mcp.url, token: "good" });
const post = (body: string, headers: Record<string, string> = {}) =>
  fetch(mcp.url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "mcp-protocol-version": MODERN_VERSION,
      ...headers,
    },
    body,
  });

describe("discovery and listing", () => {
  test("server/discover names the versions, the capability and the server", async () => {
    const { body } = await anonymous.call("server/discover");
    expect(body.result).toMatchObject({
      supportedVersions: expect.arrayContaining([MODERN_VERSION]),
      capabilities: { tools: {} },
    });
    expect(body.result._meta["io.modelcontextprotocol/serverInfo"]).toEqual({
      name: "test-server",
      version: "1.2.3",
    });
  });
  test("modern results carry the cache hints the spec asks for: nothing cached, per caller", async () => {
    const discovered = (await anonymous.call("server/discover")).body.result;
    expect(discovered).toMatchObject({ resultType: "complete", ttlMs: 0, cacheScope: "private" });
    const listed = (await anonymous.call("tools/list")).body.result;
    expect(listed).toMatchObject({ resultType: "complete", ttlMs: 0, cacheScope: "private" });
  });
  test("tools/list shows an anonymous caller only public tools, in declaration order, with the JSON schemas", async () => {
    const names = (await anonymous.call("tools/list")).body.result.tools.map(
      (tool: { name: string }) => tool.name,
    );
    expect(names).toEqual(["echo_text", "slow_tool"]);
    const listed = (await signedIn.call("tools/list")).body.result.tools;
    expect(listed.map((tool: { name: string }) => tool.name)).toEqual([
      "echo_text",
      "who_am_i",
      "slow_tool",
    ]);
    expect(listed[0]).toMatchObject({
      inputSchema: echo.inputSchema,
      outputSchema: echo.outputSchema,
    });
  });
});

describe("approval-gated tools", () => {
  test("the server refuses a registry with a tool that waits for a person's approval in kit-ai", () => {
    const guarded = defineTool({ ...echo, name: "guarded_tool", approve: true });
    expect(() =>
      createMcpServer({
        name: "guarded",
        version: "1.0.0",
        registry: createToolRegistry([guarded]),
      }),
    ).toThrow('approval step for tool(s) "guarded_tool"');
  });
});

describe("tools/call", () => {
  test("runs a tool and returns text plus structured content", async () => {
    const result = await anonymous.tool("echo_text", { text: "hi" });
    expect(result).toMatchObject({
      content: [{ type: "text", text: '{"text":"hi"}' }],
      structuredContent: { text: "hi" },
    });
    expect(result.isError).toBeUndefined();
  });
  test("the principal comes from the auth hook, never from the arguments", async () => {
    expect((await signedIn.tool("who_am_i", {})).structuredContent).toEqual({ who: "user-1" });
  });
  test("a tool the caller may not see is an unknown tool (a protocol error), not a hint that it exists", async () => {
    const { body } = await anonymous.call("tools/call", { name: "who_am_i", arguments: {} });
    expect(body.error).toMatchObject({ code: -32602, message: "Unknown tool: who_am_i" });
    expect(
      (await anonymous.call("tools/call", { name: "nope", arguments: {} })).body.error.message,
    ).toBe("Unknown tool: nope");
  });
  test("bad input is an error RESULT the agent can fix, with the problems listed", async () => {
    const result = await anonymous.tool("echo_text", { text: "far too long text" });
    expect(result).toMatchObject({
      isError: true,
      content: [{ text: "bad_input: $.text: too long" }],
    });
  });
  test("a tool that never answers fails by timeout without hanging the server", async () => {
    const result = await anonymous.tool("slow_tool", {});
    expect(result.isError).toBe(true);
  });
});

describe("transport rules", () => {
  test("a notification is accepted with 202 and no body", async () => {
    const response = await post(
      JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
    );
    expect(response.status).toBe(202);
    expect(await response.text()).toBe("");
  });
  test("GET and DELETE are 405; unknown paths 404", async () => {
    expect((await fetch(mcp.url)).status).toBe(405);
    expect((await fetch(mcp.url, { method: "DELETE" })).status).toBe(405);
    expect((await fetch(new URL("/other", mcp.url))).status).toBe(404);
  });
  test("a browser Origin that is not allowed is 403", async () => {
    expect((await post("{}", { origin: "https://evil.example" })).status).toBe(403);
  });
  test("an unknown credential is 401 with a challenge; no credential is anonymous", async () => {
    const response = await post("{}", { authorization: "Bearer bad" });
    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toContain("Bearer");
  });
  test("the 401 points an OAuth client to the resource metadata, and says when a token did not count", async () => {
    const guarded = createMcpServer({
      name: "oauth-server",
      version: "1.0.0",
      registry,
      authenticate: () => null,
      resourceMetadataUrl: resourceMetadataUrl("https://app.example.com/mcp"),
      challengeScope: "read write",
    });
    const request = (headers: Record<string, string>) =>
      guarded.fetch(
        new Request("https://app.example.com/mcp", { method: "POST", headers, body: "{}" }),
      );
    const bare = (await request({})).headers.get("www-authenticate");
    expect(bare).toBe(
      'Bearer realm="mcp", resource_metadata="https://app.example.com/.well-known/oauth-protected-resource/mcp", scope="read write"',
    );
    const stale = (await request({ authorization: "Bearer old" })).headers.get("www-authenticate");
    expect(stale).toContain('error="invalid_token"');
    expect(stale).toContain("resource_metadata=");
  });
  test("the resource metadata names the resource and its authorization servers", () => {
    expect(resourceMetadataUrl("https://app.example.com")).toBe(
      "https://app.example.com/.well-known/oauth-protected-resource",
    );
    expect(
      protectedResourceMetadata({
        resource: "https://app.example.com/mcp",
        authorizationServers: ["https://app.example.com"],
        scopes: ["read"],
      }),
    ).toMatchObject({ resource: "https://app.example.com/mcp", scopes_supported: ["read"] });
    expect(() =>
      protectedResourceMetadata({ resource: "https://a.example/mcp", authorizationServers: [] }),
    ).toThrow(/authorization server/);
  });
  test("the body cap is enforced while streaming, even without a content-length", async () => {
    const big = JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "ping",
      params: { pad: "x".repeat(2_000) },
    });
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(big));
        controller.close();
      },
    });
    const response = await fetch(mcp.url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: stream,
      duplex: "half",
    } as RequestInit);
    expect(response.status).toBe(413);
  });
  test("a content-length that understates the body does not lift the cap", async () => {
    const big = JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "ping",
      params: { pad: "x".repeat(2_000) },
    });
    const response = await createMcpServer({
      name: "cap",
      version: "1",
      onWarning: () => {},
      registry,
      limits: { maxBodyBytes: 512 },
    }).fetch(
      new Request(mcp.url, {
        method: "POST",
        headers: { "content-type": "application/json", "content-length": "10" },
        body: big,
      }),
    );
    expect(response.status).toBe(413);
  });
  test("malformed JSON, batches and a missing method are rejected with JSON-RPC errors", async () => {
    expect((await post("{not json")).status).toBe(400);
    expect((await post("[]")).status).toBe(400);
    expect((await post(JSON.stringify({ jsonrpc: "2.0", id: 1 }))).status).toBe(400);
  });
  test("an unsupported protocol version lists the supported ones (-32022)", async () => {
    const response = await post(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }), {
      "mcp-protocol-version": "1900-01-01",
    });
    const body: any = await response.json();
    expect(response.status).toBe(400);
    expect(body.error).toMatchObject({ code: -32022, data: { requested: "1900-01-01" } });
    expect(body.error.data.supported).toContain(MODERN_VERSION);
  });
  test("headers that disagree with the body are rejected (-32020): method, name, version", async () => {
    const meta = { "io.modelcontextprotocol/protocolVersion": MODERN_VERSION };
    const call = (headers: Record<string, string>, params: Record<string, unknown>) =>
      post(
        JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { ...params, _meta: meta },
        }),
        headers,
      );
    const good = { "mcp-method": "tools/call", "mcp-name": "echo_text" };
    expect(
      (
        (await (
          await call(
            { ...good, "mcp-method": "tools/list" },
            { name: "echo_text", arguments: { text: "a" } },
          )
        ).json()) as any
      ).error.code,
    ).toBe(-32020);
    expect(
      (
        (await (
          await call(
            { ...good, "mcp-name": "other" },
            { name: "echo_text", arguments: { text: "a" } },
          )
        ).json()) as any
      ).error.code,
    ).toBe(-32020);
    expect((await call(good, { name: "echo_text", arguments: { text: "a" } })).status).toBe(200);
    const mismatch = await post(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/list",
        params: { _meta: { "io.modelcontextprotocol/protocolVersion": "2025-11-25" } },
      }),
      { "mcp-method": "tools/list" },
    );
    expect(((await mismatch.json()) as any).error.code).toBe(-32020);
  });
  test("a legacy client's initialize handshake is answered and negotiated", async () => {
    const response = await post(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-06-18",
          capabilities: {},
          clientInfo: { name: "old", version: "1" },
        },
      }),
      { "mcp-protocol-version": "" },
    );
    const body: any = await response.json();
    expect(body.result).toMatchObject({
      protocolVersion: "2025-06-18",
      capabilities: { tools: {} },
      serverInfo: { name: "test-server" },
    });
    const legacyList = await fetch(mcp.url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }),
    });
    const listed: any = await legacyList.json();
    expect(listed.result.tools).toHaveLength(2);
    expect(listed.result.resultType).toBeUndefined();
    expect(listed.result.ttlMs).toBeUndefined();
    expect(listed.result.cacheScope).toBeUndefined();
  });
});

describe("what goes wrong in the host's code", () => {
  const boom = defineTool<Record<string, never>, { ok: boolean }>({
    name: "broken_tool",
    description: "Always breaks.",
    access: "public",
    inputSchema: { type: "object", additionalProperties: false },
    outputSchema: { type: "object" },
    execute: () => Promise.reject(new Error("db password is hunter2")),
  });
  const build = (changes: Partial<Parameters<typeof createMcpServer>[0]>) => {
    const reported: { error: unknown; tool?: string }[] = [];
    const server = createMcpServer({
      name: "broken",
      version: "1.0.0",
      onWarning: () => {},
      registry: createToolRegistry([boom]),
      onError: (error, context) => void reported.push({ error, ...context }),
      ...changes,
    });
    const call = async () => {
      const params = { name: "broken_tool", arguments: {} };
      const response = await server.fetch(
        new Request("http://localhost/mcp", {
          method: "POST",
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params }),
        }),
      );
      return { status: response.status, text: await response.text() };
    };
    return { call, reported };
  };

  test("a tool that throws is reported to the host, and the client learns only that it failed", async () => {
    const { call, reported } = build({});
    const { status, text } = await call();
    expect(status).toBe(200);
    expect(text).not.toContain("hunter2");
    expect(reported).toEqual([{ error: new Error("db password is hunter2"), tool: "broken_tool" }]);
  });

  for (const hook of ["authenticate", "createContext"] as const)
    test(`${hook} throwing answers a JSON-RPC internal error without the cause`, async () => {
      const { call, reported } = build({
        [hook]: () => {
          throw new Error("db password is hunter2");
        },
      });
      const { status, text } = await call();
      expect(status).toBe(500);
      expect(JSON.parse(text)).toMatchObject({ jsonrpc: "2.0", error: { code: -32603 } });
      expect(text).not.toContain("hunter2");
      expect(reported).toHaveLength(1);
    });
});

describe("limits", () => {
  test("a flood of anonymous callers does not give a signed-in caller a new allowance", async () => {
    const server = createMcpServer({
      name: "flooded",
      version: "1.0.0",
      onWarning: () => {},
      registry: createToolRegistry([echo]),
      authenticate: (request) => ({
        principal: request.headers.has("authorization") ? "user-1" : null,
      }),
      limits: { callsPerMinute: 1 },
      now: () => 0,
    });
    const call = async (headers: Record<string, string>) => {
      const params = { name: "echo_text", arguments: { text: "hi" } };
      const response = await server.fetch(
        new Request("http://localhost/mcp", {
          method: "POST",
          headers,
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params }),
        }),
      );
      return response.status;
    };
    const signedInCall = () => call({ authorization: "Bearer good" });
    expect(await signedInCall()).toBe(200);
    expect(await signedInCall()).toBe(429);
    for (let index = 0; index <= 10_002; index += 1)
      await call({ "x-forwarded-for": `address-${index}` });
    expect(await signedInCall()).toBe(429);
    // Nor does it give back the calls of an anonymous one that keeps calling.
    const anonymousCall = () => call({ "x-forwarded-for": "busy" });
    expect(await anonymousCall()).toBe(200);
    const statuses = new Set<number>();
    for (let index = 0; index < 12_000; index += 1) {
      await call({ "x-forwarded-for": `other-${index}` });
      if (index % 1_000 === 0) statuses.add(await anonymousCall());
    }
    expect([...statuses]).toEqual([429]);
  });
  test("a call with many problems is told the first ones and how many more there are", async () => {
    const server = createMcpServer({
      name: "s",
      version: "1",
      onWarning: () => {},
      registry: createToolRegistry([echo]),
    });
    const extra = Object.fromEntries(Array.from({ length: 500 }, (_, index) => [`x${index}`, 1]));
    const response = await server.fetch(toolCall("echo_text", { text: "hi", ...extra }));
    const { result } = (await response.json()) as { result: { content: { text: string }[] } };
    const text = result.content[0]?.text ?? "";
    expect(text).toContain("x0: not allowed");
    expect(text).toContain("; and 480 more");
    expect(text).not.toContain("x20:");
  });
  const toolCall = (name: string, args: unknown, headers: Record<string, string> = {}) =>
    new Request("http://localhost/mcp", {
      method: "POST",
      headers,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name, arguments: args },
      }),
    });
  test("a tool that timed out holds its place until it really ends, and is told to stop", async () => {
    const ended = Promise.withResolvers<{ ok: boolean }>();
    let signal: AbortSignal | undefined;
    const stubborn = defineTool<Record<string, never>, { ok: boolean }>({
      ...slow,
      execute: () => ended.promise,
    });
    const server = createMcpServer({
      name: "busy",
      version: "1.0.0",
      onWarning: () => {},
      onError: () => {},
      registry: createToolRegistry([stubborn, echo]),
      createContext: ({ principal }, _request, call) => {
        signal ??= call.signal;
        return { principal };
      },
      limits: { maxConcurrentCalls: 1, callTimeoutMs: 5 },
    });
    expect((await server.fetch(toolCall("slow_tool", {}))).status).toBe(200);
    expect(signal?.aborted).toBe(true);
    expect((await server.fetch(toolCall("echo_text", { text: "hi" }))).status).toBe(429);
    ended.resolve({ ok: true });
    await Bun.sleep(0);
    expect((await server.fetch(toolCall("echo_text", { text: "hi" }))).status).toBe(200);
  });
  test("an anonymous caller does not get a new allowance by writing its own x-forwarded-for", async () => {
    const serverWith = (trustedProxyHops?: number) =>
      createMcpServer({
        name: "public",
        version: "1.0.0",
        onWarning: () => {},
        registry: createToolRegistry([echo]),
        limits: { callsPerMinute: 1 },
        ...(trustedProxyHops === undefined ? {} : { trustedProxyHops }),
      });
    const statuses = async (
      server: ReturnType<typeof serverWith>,
      headers: string[],
      address = "10.0.0.1",
    ) => {
      const out: number[] = [];
      for (const header of headers) {
        const request = toolCall("echo_text", { text: "hi" }, { "x-forwarded-for": header });
        out.push((await server.fetch(request, { requestIP: () => ({ address }) })).status);
      }
      return out;
    };
    // The proxy appends the address it was reached from: the last entry is the only one the caller did not write.
    expect(await statuses(serverWith(), ["1.1.1.1, 9.9.9.9", "2.2.2.2, 9.9.9.9"])).toEqual([
      200, 429,
    ]);
    expect(await statuses(serverWith(), ["9.9.9.9", "8.8.8.8"])).toEqual([200, 200]);
    expect(
      await statuses(serverWith(2), ["1.1.1.1, 9.9.9.9, 7.7.7.7", "2.2.2.2, 9.9.9.9, 7.7.7.8"]),
    ).toEqual([200, 429]);
    // With no proxy the header says nothing: the address of the connection counts.
    expect(await statuses(serverWith(0), ["1.1.1.1", "2.2.2.2"])).toEqual([200, 429]);
  });
  test("calls over the per-minute allowance are refused (429) and the rest of the server keeps working", async () => {
    const limited = serveMcp({
      name: "limited",
      version: "1",
      onWarning: () => {},
      registry,
      limits: { callsPerMinute: 2 },
    });
    try {
      const client = createMcpTestClient(fetch, { url: limited.url });
      const statuses: number[] = [];
      for (let index = 0; index < 4; index++)
        statuses.push(
          (await client.call("tools/call", { name: "echo_text", arguments: { text: "a" } })).status,
        );
      expect(statuses).toEqual([200, 200, 429, 429]);
      expect((await client.call("tools/list")).status).toBe(200);
    } finally {
      await limited.stop();
    }
  });
});

// The server process of `bun run bench` for kit-mcp: one `Bun.serve` per mode, with a /stats endpoint (CPU and memory of this
// process) next to the MCP endpoint. `floor` is a hand-written minimal handler (read the body, parse it, answer a constant JSON):
// the cost of Bun.serve plus the least a JSON-RPC endpoint can do, so the kit's own cost reads as the difference.
import { createMcpServer } from "../../packages/kit-mcp/src/index.ts";
import { createToolRegistry, defineTool } from "../../packages/kit-tools/src/index.ts";

const mode = process.argv[2] as "floor" | "open" | "auth";

const echo = defineTool<{ text: string }, { text: string }>({
  name: "echo",
  description: "Returns its input.",
  access: "public",
  inputSchema: {
    type: "object",
    additionalProperties: false,
    required: ["text"],
    properties: { text: { type: "string", maxLength: 200 } },
  },
  outputSchema: { type: "object", required: ["text"], properties: { text: { type: "string" } } },
  execute: async ({ text }) => ({ text }),
});
const whoami = defineTool<Record<string, never>, { who: string }>({
  name: "who_am_i",
  description: "Returns the caller.",
  access: "authenticated",
  inputSchema: { type: "object", additionalProperties: false },
  outputSchema: { type: "object", required: ["who"], properties: { who: { type: "string" } } },
  execute: async (_input, context) => ({ who: context.principal ?? "nobody" }),
});
const filler = Array.from({ length: 18 }, (_, index) =>
  defineTool<{ id: number }, { ok: boolean }>({
    name: `tool_${index}`,
    description: "A tool that exists so the listing has a realistic size.",
    access: index % 2 === 0 ? "public" : "authenticated",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["id"],
      properties: { id: { type: "integer", minimum: 1 } },
    },
    outputSchema: { type: "object", required: ["ok"], properties: { ok: { type: "boolean" } } },
    execute: async () => ({ ok: true }),
  }),
);
const registry = createToolRegistry([echo, whoami, ...filler]);

const mcp = createMcpServer({
  name: "bench",
  version: "1.0.0",
  registry,
  // The benchmark tools carry no titles or hints on purpose: the listing is the size it was measured at.
  onWarning: () => {},
  // One load client: rate limiting would only measure itself, so the limits are out of the way.
  limits: { callsPerMinute: 1_000_000_000, maxConcurrentCalls: 100_000 },
  ...(mode === "auth"
    ? {
        authenticate: (request: Request) =>
          request.headers.get("authorization") === "Bearer bench-token"
            ? { principal: "user-1" }
            : null,
      }
    : {}),
});

const constant = JSON.stringify({ jsonrpc: "2.0", id: 1, result: { tools: [] } });
const floor = async (request: Request): Promise<Response> => {
  JSON.parse(await request.text());
  return new Response(constant, { headers: { "content-type": "application/json" } });
};

const server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === "/stats") {
      const usage = process.cpuUsage();
      return Response.json({
        cpuMicros: usage.user + usage.system,
        rss: process.memoryUsage().rss,
      });
    }
    return mode === "floor" ? floor(request) : mcp.fetch(request);
  },
});
console.log(`PORT ${server.port}`);

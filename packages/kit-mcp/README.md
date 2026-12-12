<div align="center">

# 🔌 @tropicalhub/kit-mcp

**An MCP server on plain `Bun.serve`, built from the same tools your assistants use.**

[![npm version](https://img.shields.io/npm/v/@tropicalhub/kit-mcp?color=cb3837&logo=npm)](https://www.npmjs.com/package/@tropicalhub/kit-mcp)
[![license: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](https://opensource.org/licenses/MIT)
[![TypeScript](https://img.shields.io/badge/TypeScript-ready-3178c6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Bun](https://img.shields.io/badge/Bun-native-f9f1e1?logo=bun&logoColor=black)](https://bun.sh)

</div>

---

## ✨ Why

- 🎯 **Same tools, new door.** Hand it the `ToolRegistry` your assistant already uses. Both doors refuse and answer a call identically because both go through `runTool`.
- 🔐 **Authentication is a hook.** Resolve the caller from a bearer token or session. The principal feeds the tool context and never comes from the request body.
- 🙈 **Hidden means hidden.** A tool the caller may not see answers like one that does not exist.
- 🚧 **Limits built in.** Body size counted while streaming, calls per minute, concurrent calls, per-call timeout and an `Origin` allow-list.
- 🕰️ **Modern and legacy clients.** Speaks the `2026-07-28` revision (per-request metadata, no session) and the `initialize` handshake of earlier revisions on the same endpoint.
- 🪶 **Stateless and dependency free.** No session ids, no GET stream, just a `Request` to `Response` handler.

## ⚡ Performance

<!-- bench:mcp.callPublic.requestsPerSecond -->42,025 `tools/call` requests per second on one `Bun.serve` process.

| What                                                    | Measured                                                                                                                                 |
| ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `tools/call`, anonymous / authenticated                 | <!-- bench:mcp.callPublic.requestsPerSecond -->42,025 / <!-- bench:mcp.callAuthenticated.requestsPerSecond -->41,859 requests per second |
| `tools/list` of public / all tools (20 declared)        | <!-- bench:mcp.listPublic.requestsPerSecond -->37,469 / <!-- bench:mcp.listAuthenticated.requestsPerSecond -->33,672 requests per second |
| Server CPU per call: kit / hand-written minimal handler | <!-- bench:mcp.callPublic.serverCpuMicrosPerRequest -->29.5 µs / <!-- bench:mcp.floor.serverCpuMicrosPerRequest -->20.9 µs               |
| p99 at 64 connections                                   | <!-- bench:mcp.callPublic.p99Ms -->3.1 ms                                                                                                |
| Size (gzip)                                             | <!-- bench:size.sizes.kit-mcp.gzipBytes /1000 -->3.3 KB                                                                                  |

Loopback, no TLS, a tool that echoes its input and an authentication hook that compares a string.

AMD Ryzen 5 4500 (12 threads), 32 GB, Bun 1.4.5, Linux; median of 3 runs on a machine checked for foreign load. Reproduce with `bun run bench` in the repository. Method and limitations: [docs/performance.md](https://github.com/TropicalHubTech/th-kit/blob/main/docs/performance.md).

## 📦 Install

```bash
bun add @tropicalhub/kit-mcp @tropicalhub/kit-tools
# or
npm install @tropicalhub/kit-mcp @tropicalhub/kit-tools
pnpm add @tropicalhub/kit-mcp @tropicalhub/kit-tools
```

## 🚀 Quick start

```ts
import { createToolRegistry, defineTool } from "@tropicalhub/kit-tools";
import { serveMcp } from "@tropicalhub/kit-mcp";

const checkStock = defineTool<{ sku: string }, { inStock: boolean }>({
  name: "check_stock",
  description: "Tells whether an item is in stock.",
  access: "public",
  inputSchema: {
    type: "object",
    additionalProperties: false,
    required: ["sku"],
    properties: { sku: { type: "string" } },
  },
  outputSchema: {
    type: "object",
    required: ["inStock"],
    properties: { inStock: { type: "boolean" } },
  },
  async execute({ sku }) {
    return { inStock: sku === "hammer" };
  },
});

const mcp = serveMcp({
  name: "stock-server",
  version: "1.0.0",
  registry: createToolRegistry([checkStock]),
});

console.log(mcp.url); // http://127.0.0.1:<free port>/mcp
// later: await mcp.stop();
```

`serveMcp` starts its own `Bun.serve` (port `0` picks a free one by default; pass `port` and `hostname` to choose).

## 🧭 Core concepts

### 🔑 Authentication

`authenticate` returns `{ principal }`, or `null` for a `401` with `WWW-Authenticate`. Without the hook every caller is anonymous and only `public` tools are listed and callable.

```ts
const mcp = serveMcp({
  name: "stock-server",
  version: "1.0.0",
  registry,
  authenticate: async (request) => {
    const token = request.headers.get("authorization")?.replace("Bearer ", "");
    const user = token ? await lookupSession(token) : null; // your code
    return user ? { principal: user.id } : null;
  },
});
```

An `authenticated` tool is hidden from `tools/list` and answers `-32602 Unknown tool` to an anonymous caller, so its existence is not revealed.

### 🧩 Context for your tools

By default a tool receives `{ principal }`. Use `createContext` to add what it needs (database handle, tenant). `claims` from `authenticate` are for this hook only and never go to the model or client:

```ts
import type { ToolContext } from "@tropicalhub/kit-tools";

interface ShopContext extends ToolContext {
  tenant: string;
}

const mcp = serveMcp<ShopContext>({
  name: "stock-server",
  version: "1.0.0",
  registry,
  authenticate: (request) => ({
    principal: request.headers.get("x-user"),
    claims: { tenant: "acme" },
  }),
  createContext: (caller) => ({
    principal: caller.principal,
    tenant: String(caller.claims?.tenant ?? ""),
  }),
});
```

### 🏠 Inside your own server

Use `createMcpServer(options).fetch` when you already run a `Bun.serve`. It answers `404` for any path other than the endpoint (`/mcp` unless you set `path`):

```ts
import { createMcpServer } from "@tropicalhub/kit-mcp";

const mcp = createMcpServer({ name: "stock-server", version: "1.0.0", registry });

Bun.serve({
  port: 3000,
  fetch: (request) =>
    new URL(request.url).pathname === mcp.path ? mcp.fetch(request) : new Response("ok"),
});
```

### ⚙️ Options

| Option            | Purpose                                                                |
| ----------------- | ---------------------------------------------------------------------- |
| `name`, `version` | Reported in server info                                                |
| `registry`        | The `ToolRegistry` to serve                                            |
| `instructions`    | Natural-language guidance for the model on how to use the server       |
| `authenticate`    | Resolves the caller, or `null` for `401`                               |
| `createContext`   | Builds the tool context for a call                                     |
| `allowedOrigins`  | Origins accepted when a request carries `Origin` (default none: `403`) |
| `path`            | Endpoint path (default `/mcp`)                                         |
| `realm`           | Realm of the `401` `WWW-Authenticate` header                           |
| `limits`          | See below                                                              |

### 🚦 Limits

| Limit                | Default        | When exceeded                            |
| -------------------- | -------------- | ---------------------------------------- |
| `maxBodyBytes`       | 64 KiB         | `413`, counted while streaming           |
| `callsPerMinute`     | 120 per caller | `429`                                    |
| `maxConcurrentCalls` | 32             | `429`                                    |
| `callTimeoutMs`      | 30 000         | error result (the tool is not cancelled) |

```ts
serveMcp({ name: "stock-server", version: "1.0.0", registry, limits: { callsPerMinute: 30 } });
```

<details>
<summary>📜 Protocol behavior</summary>

- A failed tool call (bad input, exception, bad output, timeout) becomes a result with `isError: true` and text the agent can act on, including the schema problems. An unknown tool and a malformed request are JSON-RPC errors.
- `GET` and `DELETE` answer `405`. Notifications answer `202`. Batches are not accepted.
- `MCP-Protocol-Version`, `Mcp-Method` and `Mcp-Name` headers are checked against the body (`-32020` on mismatch). An unknown version answers `-32022` with the supported ones.
- `outputSchema` and `structuredContent` are provided only for tools whose output is an object.
- Supported methods: `initialize`, `ping`, `server/discover`, `tools/list`, `tools/call`.
- Exported constants: `MODERN_VERSION`, `LEGACY_VERSIONS`, `SUPPORTED_VERSIONS`, `ErrorCode`, `DEFAULT_MCP_LIMITS`.

</details>

## 🤝 Works with

- 🧰 [`@tropicalhub/kit-tools`](https://www.npmjs.com/package/@tropicalhub/kit-tools): declare the tools this server exposes.
- 🤖 [`@tropicalhub/kit-ai`](https://www.npmjs.com/package/@tropicalhub/kit-ai): serve the very same tool objects to your own assistants.

## 🧪 Testing

`createMcpTestClient` from `@tropicalhub/kit-mcp/testing` builds the headers and `_meta` the spec requires. Point it at a real server on port `0`, or straight at `fetch` with no network:

```ts
import { createMcpServer } from "@tropicalhub/kit-mcp";
import { createMcpTestClient } from "@tropicalhub/kit-mcp/testing";

const server = createMcpServer({ name: "stock-server", version: "1.0.0", registry });
const client = createMcpTestClient((request) => server.fetch(request), {
  url: "http://localhost/mcp",
  token: "user-token", // optional: sent as a Bearer token
});

const tools = (await client.call("tools/list")).body.result.tools;
const result = await client.tool("check_stock", { sku: "hammer" });
console.log(result.structuredContent); // { inStock: true }
```

`client.call(method, params?, headers?)` returns `{ status, body }`; `client.tool(name, args?)` returns the `result` and throws on a protocol error.

## 🤖 For AI agents

This package ships an agent skill (`tropicalhub-kit-mcp`) that teaches Claude Code, Cursor, Codex and other coding agents how to use it correctly: the declarative model, a setup that compiles, the common patterns, the pitfalls and how to test. Install it into your agent with:

```bash
bunx @tropicalhub/skills install
```

The command copies the skills of every installed `@tropicalhub/*` package from `node_modules` into the skills folder of your agent. The package also ships `llms.txt`, `llms-full.txt` and an `AGENTS.md` with the full reference, generated from the code.

## 📄 License

MIT © Tropical Hub

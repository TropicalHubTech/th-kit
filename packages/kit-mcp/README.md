<div align="center">

# 🔌 @tropicalhub/kit-mcp

**An MCP server and client on plain Bun: serve the same tools your assistants use, or consume a remote MCP server as tools.**

[![npm version](https://img.shields.io/npm/v/@tropicalhub/kit-mcp?color=cb3837&logo=npm)](https://www.npmjs.com/package/@tropicalhub/kit-mcp)
[![license: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](https://opensource.org/licenses/MIT)
[![TypeScript](https://img.shields.io/badge/TypeScript-ready-3178c6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Bun](https://img.shields.io/badge/Bun-native-f9f1e1?logo=bun&logoColor=black)](https://bun.sh)

</div>

---

## ✨ Why

- 🎯 **Same tools, new door.** Hand it the `ToolRegistry` your assistant already uses. Both doors refuse and answer a call identically because both go through `runTool`.
- ✋ **No bypass of an approval gate.** A tool that declares `approve` for a person in `kit-ai` stops the boot of the MCP server (`createMcpServer` throws): MCP has no approval step, so keep approval-gated tools out of the registry served here.
- 🔐 **Authentication is a hook.** Resolve the caller from a bearer token or session. The principal feeds the tool context and never comes from the request body.
- 🙈 **Hidden means hidden.** A tool the caller may not see answers like one that does not exist.
- 🚧 **Limits built in.** Body size counted while streaming, calls per minute, concurrent calls, per-call timeout and an `Origin` allow-list.
- 🕰️ **Modern and legacy clients.** Speaks the `2026-07-28` revision (per-request metadata, no session) and the `initialize` handshake of earlier revisions on the same endpoint.
- 🪶 **Stateless and dependency free.** Nothing kept between requests, no GET stream, just a `Request` to `Response` handler.
- 🔌 **Remote servers as local tools.** `@tropicalhub/kit-mcp/client` negotiates modern or legacy MCP, caches `tools/list` as `ToolDefinition`s with prefix/rename/allowlist, keeps auth in a headers hook and returns typed errors; a deterministic fake is in `/testing`.

## ⚡ Performance

<!-- bench:mcp.callPublic.requestsPerSecond -->42,025 `tools/call` requests per second on one `Bun.serve` process.

| What                                                    | Measured                                                                                                                                 |
| ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `tools/call`, anonymous / authenticated                 | <!-- bench:mcp.callPublic.requestsPerSecond -->42,025 / <!-- bench:mcp.callAuthenticated.requestsPerSecond -->41,859 requests per second |
| `tools/list` of public / all tools (20 declared)        | <!-- bench:mcp.listPublic.requestsPerSecond -->37,469 / <!-- bench:mcp.listAuthenticated.requestsPerSecond -->33,672 requests per second |
| Server CPU per call: kit / hand-written minimal handler | <!-- bench:mcp.callPublic.serverCpuMicrosPerRequest -->29.5 µs / <!-- bench:mcp.floor.serverCpuMicrosPerRequest -->20.9 µs               |
| p99 at 64 connections                                   | <!-- bench:mcp.callPublic.p99Ms -->3.1 ms                                                                                                |
| Size (gzip)                                             | <!-- bench:size.sizes.kit-mcp.gzipBytes /1000 -->6.6 KB                                                                                  |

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

The hook runs after the whole body has arrived (never more than `maxBodyBytes` of it), so access taken back while a body was still being sent does not get one more call. The body of `request` is already read by then; a check that needs it takes it from the second argument, `authenticate: (request, { body }) => ...`.

### 🏷️ Which application is calling

`createContext` is told what the client says it is (`name`, and `version` and `title` when given):

```ts
createContext: ({ principal }, _request, { client }) => ({
  principal,
  app: client?.name ?? "unknown",
}),
```

Revision `2026-07-28` sends it with every request. Earlier ones send it only in `initialize`, so the server writes it into the `Mcp-Session-Id` it answers there and reads it back from that header: nothing is stored, and any process behind a balancer reads it. It is absent when the client declares nothing or does not return the header. **It is the client's own word:** show it and record it, never grant anything by it.

A route beside the endpoint that takes the same credential, such as one that receives the bytes of a file, learns who is calling from the same header, when the program sends it back there too:

```ts
import { clientInfoOfSession } from "@tropicalhub/kit-mcp";

const client = clientInfoOfSession(request.headers.get("mcp-session-id")); // undefined when there is none
```

Authenticate that route as you do the endpoint. The id is not signed: anybody can write one with any name, so it is a label for a screen or a history, never proof of which program called. On `2026-07-28` there is no session, so such a route is told nothing.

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

| Option            | Purpose                                                                                         |
| ----------------- | ----------------------------------------------------------------------------------------------- |
| `name`, `version` | Reported in server info                                                                         |
| `registry`        | The `ToolRegistry` to serve                                                                     |
| `instructions`    | Natural-language guidance for the model on how to use the server                                |
| `authenticate`    | Resolves the caller, or `null` for `401`                                                        |
| `createContext`   | Builds the tool context for a call                                                              |
| `onError`         | Told why a tool or a hook of yours failed (default `console.error`); the client never learns it |
| `allowedOrigins`  | Origins accepted when a request carries `Origin` (default none: `403`)                          |
| `path`            | Endpoint path (default `/mcp`)                                                                  |
| `realm`           | Realm of the `401` `WWW-Authenticate` header                                                    |
| `limits`          | See below                                                                                       |

### 🚦 Limits

| Limit                | Default        | When exceeded                              |
| -------------------- | -------------- | ------------------------------------------ |
| `maxBodyBytes`       | 64 KiB         | `413`, counted while streaming             |
| `callsPerMinute`     | 120 per caller | `429`                                      |
| `maxConcurrentCalls` | 32             | `429`                                      |
| `callTimeoutMs`      | 30 000         | error result, and `call.signal` is aborted |

```ts
serveMcp({ name: "stock-server", version: "1.0.0", registry, limits: { callsPerMinute: 30 } });
```

A call that timed out keeps its place in `maxConcurrentCalls` until its tool really ends. So that it ends, put the signal in the tool context, `createContext: ({ principal }, request, { signal }) => ({ principal, signal })`, and hand it to what the tool waits for.

A signed-in caller is counted by its principal. An anonymous one is counted by the entry of `x-forwarded-for` that your proxy added: `trustedProxyHops` says how many proxies add one (default 1; 0 ignores the header and counts the address of the connection).

<details>
<summary>📜 Protocol behavior</summary>

- A failed tool call (bad input, exception, bad output, timeout) becomes a result with `isError: true` and text the agent can act on, including the schema problems. A tool that throws `ToolRefusal` is answered `refused: <its message>`. An unknown tool and a malformed request are JSON-RPC errors.
- `GET` and `DELETE` answer `405`. Notifications answer `202`. Batches are not accepted.
- `MCP-Protocol-Version`, `Mcp-Method` and `Mcp-Name` headers are checked against the body (`-32020` on mismatch). An unknown version answers `-32022` with the supported ones.
- `outputSchema` and `structuredContent` are provided only for tools whose output is an object, and only to clients on `2025-06-18` or later (`2025-03-26` does not define them: it gets the answer as text).
- On `2026-07-28`, results the revision makes cacheable (`server/discover`, `tools/list`) carry `ttlMs: 0` and `cacheScope: "private"`: nothing is kept by clients, and the answer belongs to the caller, since `tools/list` depends on who asks. Legacy revisions get neither field.
- Supported methods: `initialize`, `ping`, `server/discover`, `tools/list`, `tools/call`.
- Exported constants: `MODERN_VERSION`, `LEGACY_VERSIONS`, `SUPPORTED_VERSIONS`, `ErrorCode`, `DEFAULT_MCP_LIMITS`.

</details>

## 🔌 Client: consuming a remote MCP server

`@tropicalhub/kit-mcp/client` connects to one remote MCP server over Streamable HTTP and turns its `tools/list` into `ToolDefinition`s the `kit-ai` loop (or any registry) uses with the same authorization, input and output checks as a local tool:

```ts
import { createToolRegistry } from "@tropicalhub/kit-tools";
import { createMcpClient } from "@tropicalhub/kit-mcp/client";

const github = createMcpClient({
  url: "https://mcp.example.com/mcp",
  name: "github",
  headers: () => ({ authorization: `Bearer ${readToken()}` }), // read at every request
  prefix: "github_", // avoids collisions when servers share a registry
  allow: ["list_pull_requests", "get_file_contents"], // optional remote-name allowlist
  timeoutMs: 30_000,
  access: "authenticated", // default: a public assistant cannot use this connection by accident
  approve: (tool) => (tool.annotations?.readOnlyHint ? undefined : true),
});

const registry = createToolRegistry(await github.tools());
```

What the client does:

- **Protocol:** tries modern `server/discover` (`2026-07-28`), falls back to the legacy `initialize` + `notifications/initialized` handshake, keeps `Mcp-Session-Id` and the negotiated `MCP-Protocol-Version`, reads `application/json` or `text/event-stream` answers, and follows `tools/list` cursors (up to 100 pages).
- **Cache:** `tools()` answers the cached list; `tools({ fresh: true })` asks the server again. `callTool(remoteName, input)` calls one remote tool directly with the same output processing as the generated tool.
- **Names:** exposed name is `rename[remote] ?? prefix + remote`; `defineTool` validates it (`snake_case`, 3 to 41 chars), and an invalid name, a duplicate mapping or an unknown `allow` entry throws `McpClientError` with `kind: "configuration"` and the fix.
- **Schemas:** the remote input schema gets `type: "object"` and `additionalProperties: false` (nested schemas stay as sent); the remote output schema is used when declared, else any object is accepted.
- **Output:** `structuredContent` wins; otherwise text is read as JSON when it parses, else returned as `{ text }`. A remote `isError` result throws `McpClientError` with `kind: "tool_error"` (through `runTool` the model sees `failed`).
- **Auth and timeout:** `headers` is a static object or a function called for every request (returning a rotated bearer token is enough); `fetch` is injectable for tests. Every request aborts after `timeoutMs` (30 s by default); auth, timeout, unavailable, protocol, not found and invalid response errors are typed on `McpClientError`.
- **HTTP safety:** `https` is required except on localhost (`http` on `127.0.0.1`, `localhost` or `[::1]`).
- **Fake:** `createFakeMcpClient({ name, tools })` from `@tropicalhub/kit-mcp/testing` exposes tools from in-memory handlers, records `calls` and fails the next call with `failNext(error)`. It accepts the same `prefix`, `rename`, `allow`, `access` and `approve` mapping options.

Only tools are consumed: resources and prompts are not part of this client, just as they are not part of the server.

## 🤝 Works with

- 🧰 [`@tropicalhub/kit-tools`](https://www.npmjs.com/package/@tropicalhub/kit-tools): declare the tools this server exposes and the client returns.
- 🤖 [`@tropicalhub/kit-ai`](https://www.npmjs.com/package/@tropicalhub/kit-ai): serve the very same tool objects to your own assistants, or give it the tools of a remote client.

## 🪪 Presentation

What a person sees of the server in an assistant's list of connectors, and what each tool looks like when the assistant asks to run it. All of it is optional for the protocol and worth doing: without it an assistant shows the technical `name` and a generic globe.

```ts
const mcp = serveMcp({
  name: "stock-server", // technical identifier
  version: "1.0.0",
  registry,
  presentation: {
    title: "Stock", // what a person reads
    description: "Check whether an item is in stock and see your own orders.",
    websiteUrl: "https://stock.example.com",
    icons: [
      {
        src: "https://stock.example.com/brand/mark-light-48.png",
        mimeType: "image/png",
        sizes: ["48x48"],
        theme: "light",
      },
      {
        src: "https://stock.example.com/brand/mark-dark-48.png",
        mimeType: "image/png",
        sizes: ["48x48"],
        theme: "dark",
      },
    ],
  },
});
```

Each tool takes `title`, `icons` and `annotations` in `defineTool` (from `@tropicalhub/kit-tools`) and the server sends them in `tools/list`:

```ts
defineTool({
  name: "delete_task",
  title: "Delete task",
  annotations: {
    readOnlyHint: false,
    destructiveHint: true,
    idempotentHint: true,
    openWorldHint: false,
  },
  // description, access, schemas, execute
});
```

**Checked when the server is created**, with a message that says the fix (all problems at once):

- `title` 1 to 100 characters and `description` 1 to 500; `websiteUrl` an absolute `https` URL.
- Every icon `src` is an absolute `https` URL or a `data:image/...;base64,` URI (a relative path cannot be resolved by a client; `http` is accepted for `localhost` only; a data URI over 32,000 characters goes in every listing and is refused). `mimeType` is PNG, JPEG, WebP or SVG and matches a data URI. `sizes` is one `"WIDTHxHEIGHT"` entry per size, or `"any"`.
- At least one icon is 48x48 or bigger (or `"any"`). With a `theme` on any icon, give both `light` and `dark`.
- A tool's own icons follow the same rules.

**Only what the negotiated revision defines is sent.** `2025-03-26` clients get `name` and `version` (a tool title travels as `annotations.title`); `2025-06-18` adds the server and tool `title`; `2025-11-25` and `2026-07-28` add `description`, `websiteUrl` and `icons` (server and tool). In the `2026-07-28` era the identity is in `_meta["io.modelcontextprotocol/serverInfo"]` of `server/discover` and of `tools/list`.

**Conformance of the tools.** Assistants ask every tool for a `title` and an explicit `annotations.readOnlyHint`; a tool that is not read-only also declares `destructiveHint` and `idempotentHint`. The server checks this at creation. `conformance: "warn"` (the default) prints one message listing each tool and what to add, through `onWarning` (default `console.warn`), because a server written before these fields existed must keep booting after an upgrade. `conformance: "error"` throws instead: use it in a server that is going to a directory review or that you own end to end. `conformanceProblems(tools)` is exported to run the same check in a test.

Choosing the hints (the spec calls all of them hints an assistant may use to decide when to ask, never a guarantee):

| Hint              | Say `true` when                                                                                                    | Default when absent |
| ----------------- | ------------------------------------------------------------------------------------------------------------------ | ------------------- |
| `readOnlyHint`    | the tool changes nothing                                                                                           | `false`             |
| `destructiveHint` | it deletes or overwrites (only for tools that are not read-only)                                                   | `true`              |
| `idempotentHint`  | repeating the same call, with the same arguments, changes nothing more                                             | `false`             |
| `openWorldHint`   | it reaches the outside world (the web, other people's systems); `false` when it only touches what this server owns | `true`              |

A create tool that takes an optional client-generated `id` is idempotent only when the caller passes the id, so declare `idempotentHint: false` and say in the description that sending an `id` makes a retry safe.

### Where each assistant gets the icon (researched from the sources below; checked against the spec and docs, not from memory)

| Assistant                               | Server icon                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | Tool title and hints                                                                                                                                                                                                                                                                                                                                                          |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Claude** (claude.ai, Desktop, mobile) | A **custom connector** shows a favicon, not `serverInfo.icons`: Claude Desktop fetches connector favicons from `www.google.com` / `*.gstatic.com` ([Claude Desktop firewall](https://claude.com/docs/third-party/claude-desktop/firewall), [telemetry](https://claude.com/docs/third-party/claude-desktop/telemetry)), and users report the request is `google.com/s2/favicons?domain=<registrable domain>&sz=64` ([claude-ai-mcp#838](https://github.com/anthropics/claude-ai-mcp/issues/838), user report). `serverInfo.icons` is not read for custom connectors ([claude-ai-mcp#152](https://github.com/anthropics/claude-ai-mcp/issues/152), [#882](https://github.com/anthropics/claude-ai-mcp/issues/882), open, user reports). The icon is captured when the connector is added and does not refresh ([#882](https://github.com/anthropics/claude-ai-mcp/issues/882)). A **directory** connector shows "a named card with logo" uploaded in the submission ([directory vs custom](https://claude.com/docs/connectors/building/directory-vs-custom), [submission](https://claude.com/docs/connectors/building/submission)). | The directory review requires a `title` and `readOnlyHint` or `destructiveHint` on every tool; read-only tools can run without per-call confirmation ([review criteria](https://claude.com/docs/connectors/building/review-criteria)).                                                                                                                                        |
| **Claude Code**                         | Text list in the terminal; no icon is documented.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Reads `readOnlyHint` (runs read-only calls in parallel) and `idempotentHint` (may repeat a call once after a dropped connection) ([MCP docs](https://code.claude.com/docs/en/mcp)).                                                                                                                                                                                           |
| **ChatGPT / Codex**                     | A custom MCP server is added by typing a name and a description ([add a custom MCP server](https://developers.openai.com/api/docs/guides/developer-mode)); the logo and name of a published plugin come from the submission form and the plugin manifest, after a domain-verification challenge hosted at the server's origin ([submission](https://developers.openai.com/plugins/deploy/submission)). `serverInfo.icons` is not documented as a source.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Submission asks for explicit `readOnlyHint`, `openWorldHint` and `destructiveHint` on every tool, with a justification each; annotations "help ChatGPT and Codex choose appropriate confirmation and safety behavior" ([submission](https://developers.openai.com/plugins/deploy/submission), [build an MCP server](https://developers.openai.com/plugins/build/mcp-server)). |
| **Grok**                                | Connectors are added by URL at grok.com/connectors ([connectors](https://docs.grok.com/grok/connectors.md)); the docs do not describe where a custom connector's icon comes from. Treat it as the favicon of the domain, unverified.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | Not documented.                                                                                                                                                                                                                                                                                                                                                               |

What this means for a server: **put the icon in `serverInfo` (this package) and also serve a favicon set at the origin of the MCP URL** (`/favicon.ico`, a 48/96/192 PNG and `apple-touch-icon`, linked from the home page), because Claude's custom connectors show the domain favicon and do not read `serverInfo` (one user reported an icon appearing later without a change on their side, another could not reproduce it: [claude-ai-mcp#152](https://github.com/anthropics/claude-ai-mcp/issues/152)). A favicon behind a login or an access-code page is invisible to Google's crawler and to the client: keep the favicon files, and ideally the home page's `<link rel="icon">`, public. Known gap: a connector under a second-level public suffix such as `.com.br` is looked up by the suffix (`com.br`) and shows a generic glyph ([claude-ai-mcp#838](https://github.com/anthropics/claude-ai-mcp/issues/838)); `serverInfo.icons` is the part that will fix it once Claude reads it.

The protocol side, from the schema of the latest revision ([`schema.ts` 2026-07-28](https://github.com/modelcontextprotocol/modelcontextprotocol/blob/main/schema/2026-07-28/schema.ts), [discovery](https://modelcontextprotocol.io/specification/2026-07-28/server/discover), [tools](https://modelcontextprotocol.io/specification/2026-07-28/server/tools), [SEP-973](https://modelcontextprotocol.io/seps/973-expose-additional-metadata-for-implementations-res)):

- `Implementation` is `name`, `version`, plus `title`, `description`, `websiteUrl` and `icons` (the last four optional; `title` since 2025-06-18, the other three since 2025-11-25).
- `Icon` is `src` (an HTTP/HTTPS URL or a base64 `data:` URI), `mimeType`, `sizes` (`"48x48"` entries or `"any"`) and `theme` (`"light"` for a light background, `"dark"` for a dark one). Clients that render icons must support PNG and JPEG and should support SVG and WebP. Consumers should check that an icon's URL is on the same domain as the server or a trusted one, and should treat SVG with care because it can contain script. The text in the schema says SHOULD; the SEP proposed MUST.
- `Tool` is `name`, `title`, `description`, `icons`, `inputSchema`, optional `outputSchema` and `annotations`. Display name precedence is `title`, then `annotations.title`, then `name`. `ToolAnnotations` are `readOnlyHint` (default `false`), `destructiveHint` (default `true`, only meaningful when not read-only), `idempotentHint` (default `false`, same) and `openWorldHint` (default `true`). All are hints: clients must treat annotations from an untrusted server as untrusted.
- `outputSchema` describes the `structuredContent` a tool returns next to its text `content`; the `2026-07-28` revision allows any JSON Schema 2020-12 value, this package sends it for object outputs only.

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

Pass `clientInfo: { name, version }` to it to test what your tools do with the calling application.

`client.call(method, params?, headers?)` returns `{ status, body }`; `client.tool(name, args?)` returns the `result` and throws on a protocol error.

For an application test that consumes a remote server, `createFakeMcpClient` from `@tropicalhub/kit-mcp/testing` serves in-memory tools with the same mapping options, records `calls` and can `failNext(error)`:

```ts
import { createFakeMcpClient } from "@tropicalhub/kit-mcp/testing";

const fake = createFakeMcpClient({
  name: "github",
  prefix: "github_",
  tools: [
    {
      name: "list_issues",
      description: "Lists open issues.",
      inputSchema: {
        type: "object",
        properties: { repo: { type: "string" } },
        required: ["repo"],
      },
      handler: ({ repo }) => ({ issues: [{ repo }] }),
    },
  ],
});
const [listIssues] = await fake.tools();
await listIssues.execute({ repo: "acme/app" }, { principal: "user-1" });
fake.calls; // [{ name: "list_issues", input: { repo: "acme/app" } }]
```

## 🤖 For AI agents

This package ships an agent skill (`tropicalhub-kit-mcp`) that teaches Claude Code, Cursor, Codex and other coding agents how to use it correctly: the declarative model, a setup that compiles, the common patterns, the pitfalls and how to test. Install it into your agent with:

```bash
bunx @tropicalhub/skills install
```

The command copies the skills of every installed `@tropicalhub/*` package from `node_modules` into the skills folder of your agent. The package also ships `llms.txt`, `llms-full.txt` and an `AGENTS.md` with the full reference, generated from the code.

## 📄 License

MIT © Tropical Hub

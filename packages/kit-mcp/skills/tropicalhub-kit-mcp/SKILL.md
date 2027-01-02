---
name: tropicalhub-kit-mcp
description: Serves tools to external AI agents as an MCP (Model Context Protocol) server over HTTP with @tropicalhub/kit-mcp on plain Bun.serve, and consumes remote MCP servers as tools with @tropicalhub/kit-mcp/client. Use when code imports "@tropicalhub/kit-mcp" or "@tropicalhub/kit-mcp/client", or the user asks to build or secure an MCP server, expose the same tools an assistant uses to Claude, Cursor or other MCP clients, connect GitHub, Linear, Playwright or another remote MCP server to an assistant, authenticate MCP callers with a bearer token, rate limit or size limit an MCP endpoint, give tools a database or tenant context, or test an MCP endpoint or client. Covers serveMcp, createMcpServer, presentation (title, icons, website), tool titles and annotations, authenticate, createContext, allowedOrigins, limits, hidden authenticated tools, isError results, protocol headers, createMcpTestClient, createMcpClient, allow, prefix, rename, approve, timeout, server/discover, initialize fallback, SSE responses, McpClientError and createFakeMcpClient.
---

# @tropicalhub/kit-mcp

Use this skill when an MCP endpoint is created, secured, extended or tested in a project that depends on `@tropicalhub/kit-mcp`. Do not write JSON-RPC handling, tool listing, argument validation or rate limiting by hand: the server does them.

## Mental model

- A **tool is declared once** with `defineTool` from `@tropicalhub/kit-tools` and collected in a `createToolRegistry`. The MCP server serves that registry; the AI loop of `@tropicalhub/kit-ai` serves the same objects. Both run `runTool`, so access, input check and output check are identical on both doors.
- `createMcpServer(options).fetch` is a plain `Request => Response` handler. `serveMcp(options)` wraps it in its own `Bun.serve` and returns `{ server, url, stop }`.
- The server is **stateless**: no stored sessions, no GET stream, no batches. It speaks the 2026-07-28 revision (per-request metadata) and the older `initialize` handshake on the same endpoint. Supported methods: `initialize`, `ping`, `server/discover`, `tools/list`, `tools/call`. Only tools; no resources or prompts.
- **Who is calling** is decided by your `authenticate` hook, from the request (a bearer token, a session). The principal feeds `context.principal` of every tool; it never comes from the request body.
- A tool the caller may not see answers as a tool that does not exist (`-32602 Unknown tool`).
- A tool with `approve` (`true` or a function) waits for a person in `kit-ai`; MCP has no approval step, so `createMcpServer` refuses the registry at boot. Keep approval-gated tools out of the MCP registry.
- The **client** (`@tropicalhub/kit-mcp/client`) wraps one remote server: `createMcpClient` negotiates modern or legacy MCP, caches `tools/list` as `ToolDefinition`s (prefix, rename, allowlist, approve mapping, timeout) and calls `tools/call`; authentication is a headers hook, and the fake is in `/testing`.

## Install

```bash
bun add @tropicalhub/kit-mcp @tropicalhub/kit-tools
```

## Pattern 1: the smallest server

```ts
import { createToolRegistry, defineTool } from "@tropicalhub/kit-tools";
import { serveMcp } from "@tropicalhub/kit-mcp";

export const checkStock = defineTool<{ sku: string }, { name: string; inStock: boolean }>({
  name: "check_stock",
  description:
    "Tells whether an item is in stock. Ask for it when the person wants to know if something is available.",
  access: "public",
  inputSchema: {
    type: "object",
    additionalProperties: false,
    required: ["sku"],
    properties: { sku: { type: "string", minLength: 1, maxLength: 40 } },
  },
  outputSchema: {
    type: "object",
    additionalProperties: false,
    required: ["name", "inStock"],
    properties: { name: { type: "string" }, inStock: { type: "boolean" } },
  },
  async execute({ sku }) {
    return { name: sku, inStock: sku === "hammer" };
  },
});

export const registry = createToolRegistry([checkStock]);

export const mcp = serveMcp({
  name: "stock-server",
  version: "1.0.0",
  instructions: "Use check_stock to look up whether an item is available before answering.",
  registry,
});
// mcp.url (http://127.0.0.1:<port>/mcp), await mcp.stop()
```

Without `authenticate`, every caller is anonymous and sees only `public` tools. `serveMcp` binds `127.0.0.1` on a random port by default; pass `port` and `hostname` for a deployment.

## Pattern 2: authentication

`authenticate(request, { body })` runs on every request, after the body has arrived (so access taken back while it was still being sent does not count), and may be async. `request` is already consumed: read `body` from the second argument if you sign over it. Return `{ principal }` to accept, or `null` to answer `401` with `WWW-Authenticate: Bearer realm=...`.

```ts
import { serveMcp, type McpPrincipal } from "@tropicalhub/kit-mcp";
import { registry } from "./server";

const SESSIONS = new Map([["user-token", "user-1"]]); // your session lookup

function authenticate(request: Request): McpPrincipal | null {
  const header = request.headers.get("authorization");
  if (header === null) return { principal: null }; // anonymous allowed: public tools only
  const user = SESSIONS.get(header.replace(/^Bearer /, ""));
  return user ? { principal: user } : null; // a bad token is a 401
}

export const secured = serveMcp({
  name: "stock-server",
  version: "1.0.0",
  registry,
  authenticate,
  port: 3001,
  hostname: "0.0.0.0",
});
```

For OAuth clients (Claude custom connectors), pass `resourceMetadataUrl: resourceMetadataUrl("https://app.example.com/mcp")` (and `challengeScope`): the 401 then carries `resource_metadata` and the client can discover the authorization server. `@tropicalhub/kit-auth/oauth` gives the server and `verifyAccessToken` for `authenticate`.

Returning `null` for a missing token means anonymous callers get `401` too, even for public tools. Return `{ principal: null }` when you want anonymous access to public tools.

## Pattern 3: a context for your tools

The default tool context is only `{ principal }`. A tool that needs a database handle or a tenant needs `createContext`. `claims` set in `authenticate` are available only there; they never reach the model or the client.

```ts
import { createToolRegistry, defineTool, type ToolContext } from "@tropicalhub/kit-tools";
import { serveMcp } from "@tropicalhub/kit-mcp";

interface ShopContext extends ToolContext {
  tenant: string;
}

const whoAmI = defineTool<Record<string, never>, { tenant: string }, ShopContext>({
  name: "who_am_i",
  description: "Tells which shop the signed-in caller belongs to.",
  access: "authenticated",
  inputSchema: { type: "object", additionalProperties: false },
  outputSchema: {
    type: "object",
    additionalProperties: false,
    required: ["tenant"],
    properties: { tenant: { type: "string" } },
  },
  async execute(_input, context) {
    return { tenant: context.tenant };
  },
});

export const tenantServer = serveMcp<ShopContext>({
  name: "shop-server",
  version: "1.0.0",
  registry: createToolRegistry([whoAmI]),
  authenticate: (request) => {
    const token = request.headers.get("authorization");
    return token === "Bearer acme-token"
      ? { principal: "user-1", claims: { tenant: "acme" } }
      : null;
  },
  createContext: (caller) => ({
    principal: caller.principal,
    tenant: String(caller.claims?.tenant ?? ""),
  }),
});
```

`createContext(caller, request, { signal, client })` also learns which application is calling: `client?.name` (with `version` and `title` when given), as the client says itself. Record it, show it, never authorise by it. A route beside the endpoint that takes the same credential (a file upload) reads the same name with `clientInfoOfSession(request.headers.get("mcp-session-id"))`, when the program sends the header back there; it is undefined on `2026-07-28`, which has no session, and the id is not signed, so it is a label, never proof.

## Pattern 4: inside your own Bun.serve

```ts
import { createMcpServer } from "@tropicalhub/kit-mcp";
import { registry } from "./server";

const mcp = createMcpServer({ name: "stock-server", version: "1.0.0", registry });

Bun.serve({
  port: 3000,
  fetch: (request) =>
    new URL(request.url).pathname === mcp.path ? mcp.fetch(request) : new Response("ok"),
});
```

`mcp.fetch` answers `404` for any path other than `mcp.path` (`/mcp` unless `path` is set).

## Pattern 5: limits and origins

```ts
import { createMcpServer, DEFAULT_MCP_LIMITS } from "@tropicalhub/kit-mcp";
import { registry } from "./server";

export const limited = createMcpServer({
  name: "stock-server",
  version: "1.0.0",
  registry,
  allowedOrigins: ["https://app.example.com"], // only for browser clients; default none
  limits: {
    callsPerMinute: 30,
    callTimeoutMs: 10_000,
    maxBodyBytes: DEFAULT_MCP_LIMITS.maxBodyBytes,
  },
});
```

Defaults: `maxBodyBytes` 64 KiB (`413`, counted while streaming), `callsPerMinute` 120 per caller (`429`), `maxConcurrentCalls` 32 (`429`), `callTimeoutMs` 30000.

## Pattern 6: presentation and tool hints

```ts
const mcp = serveMcp({
  name: "stock-server",
  version: "1.0.0",
  registry,
  presentation: {
    title: "Stock",
    description: "Check whether an item is in stock.",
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
  conformance: "error",
});
```

Every `defineTool` also takes `title` and `annotations` (`readOnlyHint`, and for a tool that is not read-only `destructiveHint` and `idempotentHint`; `openWorldHint: false` when it only touches what the server owns). `conformance: "warn"` (default) prints what is missing; `"error"` refuses to boot. Icons must be absolute `https` URLs or `data:` URIs, one of them 48x48 or bigger, and both `light` and `dark` when `theme` is used. The server sends each revision only the fields it defines. Claude's custom connectors show the favicon of the server's domain, not these icons: also serve `/favicon.ico` and a PNG at the origin, outside any login.

## What the caller sees

- Tool failures (bad input, exception, bad output, timeout) are a normal result with `isError: true` and a text the agent can act on, for example `bad_input: $.sku: expected string, got integer`. The schema problems are included on purpose (MCP always runs `runTool` with `explain`).
- Pass `onError: (error, { tool }) => ...` to learn why a tool or a hook (`authenticate`, `createContext`) failed; the default is `console.error`. A hook that throws answers `-32603` with status 500 and no cause.
- A tool that throws `new ToolRefusal("This project does not exist.")` answers `isError: true` with `refused: This project does not exist.`.
- An unknown or hidden tool is the JSON-RPC error `-32602 Unknown tool: <name>`; a malformed request is a JSON-RPC error.
- `structuredContent` and a listed `outputSchema` exist only for tools whose output schema has `type: "object"`, and not for a client on `2025-03-26` (or sending no version header), which gets the text only.
- `GET` and `DELETE` answer `405`; notifications answer `202`; a request with an `Origin` outside `allowedOrigins` answers `403`.

## Pattern 7: consume a remote MCP server as tools

Use `createMcpClient` from `@tropicalhub/kit-mcp/client` to bring GitHub, Linear, Playwright or any custom MCP server into `kit-ai` with the same `ToolDefinition`s and `runTool` checks as a local tool. `tools()` caches the adapted list; `tools({ fresh: true })` asks the server again.

```ts
import { createToolRegistry } from "@tropicalhub/kit-tools";
import { createMcpClient } from "@tropicalhub/kit-mcp/client";

const remote = createMcpClient({
  url: "https://mcp.example.com/mcp",
  name: "github",
  headers: () => ({ authorization: `Bearer ${process.env.GITHUB_TOKEN}` }),
  prefix: "github_", // or rename: { list_issues: "list_issues" } for names that break snake_case
  allow: ["list_pull_requests", "get_file_contents"], // optional remote-name allowlist
  timeoutMs: 30_000,
  access: "authenticated", // default; a public assistant cannot use the credential by accident
  approve: (tool) => (tool.annotations?.readOnlyHint ? undefined : true),
});
const registry = createToolRegistry(await remote.tools());
await remote.callTool("list_pull_requests", { repo: "acme/app" }); // direct call by remote name
```

The client tries modern `server/discover` (`2026-07-28`), falls back to legacy `initialize` + `notifications/initialized`, keeps `Mcp-Session-Id` and the negotiated protocol version, reads JSON or SSE answers, follows `tools/list` cursors (100 pages max) and validates the remote schemas: the input schema gets `type: "object"` and `additionalProperties: false`; the output schema is the remote one or `{ type: "object" }`, and output is `structuredContent`, else JSON text, else `{ text }`. Every failure is `McpClientError` with `kind` (`auth | timeout | unavailable | protocol | invalid_response | tool_error | not_found | configuration`) plus `status`/`code` when known. `url` must be https except on localhost. For tests, `createFakeMcpClient` from `@tropicalhub/kit-mcp/testing` accepts the same mapping options, records `calls` and fails the next call with `failNext(error)`.

## Pitfalls (each one verified against the source)

1. **`authenticate` returning `null` is a 401 for everyone,** including `tools/list` of public tools. Return `{ principal: null }` for anonymous callers you want to serve.
2. **No `createContext`, no extra context.** A tool typed with a richer context receives only `{ principal }`; reading `context.db` or `context.tenant` yields `undefined`, which typically surfaces as `bad_output` or `failed`. Always pair a custom context type with `createContext` (and `serveMcp<Ctx>` or `createMcpServer<Ctx>`).
3. **Never take identity from tool arguments.** Scope data by `context.principal` (or claims-derived context). The body is untrusted.
4. **Origin checks are on by default.** Any request that carries an `Origin` header and is not in `allowedOrigins` gets `403`; native clients send no `Origin` and are not affected. The server adds no CORS headers, so a cross-origin browser client also needs CORS handling from your own `Bun.serve` wrapper.
5. **`serveMcp` listens on `127.0.0.1`, random port.** In a container or behind a proxy pass `hostname: "0.0.0.0"` and a fixed `port`, and terminate TLS in front: the server speaks plain HTTP.
6. **Rate limits are per process and per caller.** The key is the principal, or for anonymous callers the `X-Forwarded-For` entry `trustedProxyHops` places from the right (default 1: one proxy in front). Set 2 behind a CDN and a proxy, or everybody who comes through one CDN address shares an allowance; set 0 with no proxy, or callers write the header themselves. Without the header the address of the connection counts, when `fetch` receives the server (`Bun.serve({ fetch: mcp.fetch })` does; a wrapper must pass it on). With several instances the effective limit is multiplied.
7. **A timeout cancels only a tool that listens.** After `callTimeoutMs` the client gets `failed: the tool took too long` and the `signal` of `createContext(caller, request, { signal })` is aborted. A tool that ignores it keeps running, its side effects still happen, and it holds a place of `maxConcurrentCalls` until it ends: a tool that never ends takes that place for good. Put the signal in the context, pass it to `fetch` and queries, and make mutating tools idempotent.
8. **Listings are public to whoever can list.** Names, descriptions, input schemas and (for object outputs) output schemas go to the client. Authenticated tools are listed only to a caller with a principal. Never put secrets or internal hints in them.
9. **Build the registry before the server.** Listings are computed once at `createMcpServer`; later changes are not reflected.
10. **Stateless means: no stored sessions, no SSE, no batching, no resources or prompts.** The `Mcp-Session-Id` that answers `initialize` only carries the client's name back; no request needs it. A client that requires them will not work with this server; a client that sends batched JSON-RPC gets `400`.
11. **Protocol headers are checked.** For 2026-07-28 requests, `MCP-Protocol-Version`, `Mcp-Method` and (for `tools/call`) `Mcp-Name` must match the body and `params._meta`, else `-32020`. A request with no version header is treated as legacy. Hand-written curl calls often fail here; use `createMcpTestClient` in tests.
12. **Keep tool output small and flat.** It is JSON-stringified into `content` for every call, and the request body limit is 64 KiB.
13. **Presentation is checked at creation and throws.** An `http` icon, a relative path, a size such as `"48 96"`, no icon of 48x48 or bigger, or a theme without its pair stops the boot with the fix in the message.
14. **A create tool with an optional client `id` is not idempotent without it.** Declare `idempotentHint: false` and say in the description that sending the `id` makes a retry safe; `true` would invite an assistant to repeat a call that then duplicates.
15. **Stop test servers.** `serveMcp` in a test needs `await mcp.stop()` (for example in `afterAll`), or the process keeps its port.
16. **Approval belongs to `kit-ai`.** A tool with `approve: true` or a function makes `createMcpServer` throw at boot; do not strip `approve` to expose it here, because that skips the human gate. Use a separate registry for the MCP door. On the client side, `approve(tool)` translates remote tools into that gate.
17. **A remote tool name is not a local tool name.** Remote names may have dots, hyphens, capitals or exceed 41 characters; `defineTool` requires `snake_case`. Give `prefix` or `rename` for those or the client throws `configuration` with the fix. Two remote tools that map to one local name also fail.
18. **Remote schemas are untrusted.** The client normalizes the top-level input schema to `additionalProperties: false` and sanitizes inconsistent read-only hints; a server's annotations are hints, not a guarantee. A remote `isError` becomes `tool_error`, which `runTool` hides as `failed` from the model.
19. **The client is tools only.** Resources, prompts, GET streams and batches are not consumed; the server side has the same scope.

## Test it

`createMcpTestClient(send, { url, token? })` from `@tropicalhub/kit-mcp/testing` builds the headers and `_meta`; `createFakeMcpClient` serves in-memory remote tools with `handler`, records `calls` and fails the next call with `failNext(error)`. `send` can be `fetch` (against `serveMcp`) or `(request) => server.fetch(request)` (no network, no port).

```ts
import { expect, test } from "bun:test";
import { createMcpServer } from "@tropicalhub/kit-mcp";
import { createMcpTestClient } from "@tropicalhub/kit-mcp/testing";
import { registry } from "./server";

const server = createMcpServer({
  name: "stock-server",
  version: "1.0.0",
  registry,
  authenticate: (request) => {
    const header = request.headers.get("authorization");
    if (header === null) return { principal: null };
    return header === "Bearer user-token" ? { principal: "user-1" } : null;
  },
});
const client = createMcpTestClient((request) => server.fetch(request), {
  url: "http://localhost/mcp",
});

test("lists the tool and calls it", async () => {
  const tools = (await client.call("tools/list")).body.result.tools;
  expect(tools.map((tool: { name: string }) => tool.name)).toEqual(["check_stock"]);
  expect((await client.tool("check_stock", { sku: "hammer" })).structuredContent).toEqual({
    name: "hammer",
    inStock: true,
  });
});

test("a bad argument is an error result the agent can read", async () => {
  const result = await client.tool("check_stock", { sku: 5 });
  expect(result.isError).toBe(true);
  expect(result.content[0].text).toContain("bad_input");
});

test("a bad token is refused with 401", async () => {
  const bad = createMcpTestClient((request) => server.fetch(request), {
    url: "http://localhost/mcp",
    token: "nope",
  });
  expect((await bad.call("tools/list")).status).toBe(401);
});
```

To prove a tool that returns something its `outputSchema` forbids is reported as `bad_output` (and never as data), declare a test double whose output type is wide (`unknown`), so `execute` can break the schema without a cast. A typed `defineTool<I, O>` makes the real tool's `execute` return `O`, so the real tool cannot be made to return a wrong shape without `as unknown as`; the double keeps the schema as the only contract.

```ts
import { expect, test } from "bun:test";
import { createToolRegistry, defineTool } from "@tropicalhub/kit-tools";
import { createMcpServer } from "@tropicalhub/kit-mcp";
import { createMcpTestClient } from "@tropicalhub/kit-mcp/testing";

const brokenStock = defineTool<{ sku: string }, { inStock: unknown }>({
  name: "broken_stock",
  description: "Test double that answers with a value its output schema forbids.",
  access: "public",
  inputSchema: {
    type: "object",
    additionalProperties: false,
    required: ["sku"],
    properties: { sku: { type: "string" } },
  },
  outputSchema: {
    type: "object",
    additionalProperties: false,
    required: ["inStock"],
    properties: { inStock: { type: "boolean" } },
  },
  async execute() {
    return { inStock: "yes" };
  },
});
const brokenServer = createMcpServer({
  name: "stock-server",
  version: "1.0.0",
  registry: createToolRegistry([brokenStock]),
  authenticate: () => ({ principal: null }),
});
const brokenClient = createMcpTestClient((request) => brokenServer.fetch(request), {
  url: "http://localhost/mcp",
});

test("an output that breaks the schema is an error result, not data", async () => {
  const result = await brokenClient.tool("broken_stock", { sku: "hammer" });
  expect(result.isError).toBe(true);
  expect(result.content[0].text).toContain("bad_output");
  expect(result.structuredContent).toBeUndefined();
});
```

`client.call(method, params?, headers?)` returns `{ status, body }`; `client.tool(name, args?)` returns the JSON-RPC `result` and throws on a protocol error. To prove parity with the assistant door, run the same tool through `runTool` and through the client and compare (see the `tropicalhub-kit-tools` skill).

## Before you say you are done

- [ ] Tools come from one `createToolRegistry`; no tool logic or validation lives in the server wiring.
- [ ] `authenticate` returns `{ principal: null }` for anonymous callers you want, `null` only for bad credentials.
- [ ] A custom tool context has a matching `createContext`; identity comes from the principal, not arguments.
- [ ] Origins, limits, `hostname` and `port` are set for the deployment; TLS terminates in front.
- [ ] Mutating tools are idempotent (timeouts do not cancel them) and no tool descriptions or schemas hold secrets.
- [ ] Every tool has a `title` and an explicit `readOnlyHint` (plus `destructiveHint` and `idempotentHint` when it writes), and the server has a `presentation`.
- [ ] Tests cover the listing, a happy call, a bad argument and a refused caller; test servers are stopped.
- [ ] `bun test`, typecheck and lint are clean.

## Reference

`references/protocol.md` in this skill. Complete API: `node_modules/@tropicalhub/kit-mcp/llms-full.txt` and `node_modules/@tropicalhub/kit-mcp/README.md`. Tool declaration: the `tropicalhub-kit-tools` skill; assistants: the `tropicalhub-kit-ai` skill.

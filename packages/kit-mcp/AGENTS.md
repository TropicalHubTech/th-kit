# @tropicalhub/kit-mcp

An MCP server over HTTP (`Bun.serve`) built from the same tool registry as the assistant. It speaks the 2026-07-28 revision (per-request metadata, no session) and also the `initialize` handshake of earlier revisions, on the same endpoint.

## Exposing the tools

```ts
const registry = createToolRegistry([checkStock, myOrders]);
const mcp = serveMcp({
  name: "my-server",
  version: "1.0.0",
  registry,
  authenticate: (request) => {
    const principal = sessionFrom(request);
    return principal ? { principal } : null;
  },
});
// mcp.url, await mcp.stop()
```

Or `createMcpServer(options).fetch` inside your own `Bun.serve`.

## Rules the server applies

- A tool whose `approve` is `true` or a function waits for a person in `kit-ai`; MCP has no approval step, so `createMcpServer` throws at boot naming those tools. Serve a registry without approval-gated tools here.
- `authenticate` returns `{ principal }`, or `null` for a 401 with `WWW-Authenticate` (with `resourceMetadataUrl` it carries `resource_metadata="..."`, which is how an OAuth client such as Claude finds the authorization server, plus `error="invalid_token"` when a token was sent; `challengeScope` adds `scope`). `resourceMetadataUrl(resource)` and `protectedResourceMetadata({ resource, authorizationServers })` build the address and the RFC 9728 document; `@tropicalhub/kit-auth/oauth` serves both for you; without the hook every caller is anonymous and only sees `public` tools. The principal feeds `context.principal` (and `createContext` adds what the tool needs); it never comes from the body.
- `authenticate(request, { body })` runs after the body has arrived, read up to `maxBodyBytes` into one buffer before anybody is authenticated, so a body sent slowly cannot outlive the access of its sender. `request` is already consumed.
- `createContext` receives `call.client` (`McpClientInfo`: name, version, title), cleaned and cut to 100 characters each: from `_meta` on `2026-07-28`; before it, from the `Mcp-Session-Id` that `initialize` answers with, which carries it (nothing is stored). Self-reported: never an input to authorisation.
- `clientInfoOfSession(request.headers.get("mcp-session-id"))` reads the same name in a route beside the endpoint that takes the same credential (the bytes of a file). Undefined without the header, for an id this server did not write, and for a client on `2026-07-28`, which has no session. Authenticate the route by itself; the id is not signed, so it is the client's own word, never proof.
- A tool that throws `ToolRefusal` answers `isError: true` with `refused: <message>`.
- A tool the caller cannot see responds as nonexistent (`-32602 Unknown tool`), without revealing that it exists.
- A tool failure (invalid input, exception, output outside the schema) becomes a result with `isError: true` and text the agent can act on (including the schema problems); an unknown tool and a malformed request are JSON-RPC errors.
- Origin: any `Origin` outside `allowedOrigins` gets a 403. GET and DELETE get a 405. A notification gets a 202. The `MCP-Protocol-Version`, `Mcp-Method` and `Mcp-Name` headers are checked against the body (`-32020`); an unknown version returns `-32022` with the supported ones.
- Limits (`limits`): maximum body size counted while reading (413), calls per minute per caller (429), concurrent calls, time per call. No GET stream and no stored session (`Mcp-Session-Id` only carries the client's name; the server never requires it and never answers 404 for it).
- `outputSchema` and `structuredContent` only for tools with an object output, and only to revisions that define them (not `2025-03-26`).
- A cacheable result of the `2026-07-28` revision (`server/discover`, `tools/list`) carries `ttlMs: 0` and `cacheScope: "private"`: nothing is worth caching, and the answer depends on who asks. Legacy revisions get neither field.
- `presentation` (title, description, website, icons) and each tool's `title`, `icons` and `annotations` are checked at creation and sent only in the fields the negotiated revision defines. A tool without a title or an explicit `readOnlyHint` (and, if it writes, `destructiveHint` and `idempotentHint`) is a warning, or an error with `conformance: "error"`. Where each assistant takes the icon from: README, section "Presentation".

## Consuming a remote server

`@tropicalhub/kit-mcp/client` exports `createMcpClient({ url, name?, headers?, fetch?, timeoutMs?, allow?, prefix?, rename?, access?, approve? })`. It negotiates `server/discover` (modern 2026-07-28) and falls back to legacy `initialize` + `notifications/initialized`, keeps `Mcp-Session-Id` and the negotiated protocol version, reads JSON or event-stream answers, follows `tools/list` cursors (100 pages max) and caches the adapted tools.

- `client.tools({ fresh? })` returns `ToolDefinition[]`: input schema normalized with `type: "object"` and `additionalProperties: false`, remote output schema when declared else `{ type: "object" }`, remote description/title/hints copied (inconsistent readOnly hints sanitized), `access` default `"authenticated"`; `prefix`/`rename` map remote names; `allow` filters by remote name and fails if an allowed name is missing; duplicate local names fail; `approve(tool)` maps to the tool's `approve` gate.
- `client.callTool(remoteName, input, { signal? })` calls by remote name and applies the same allowlist and output processing (`structuredContent`, else JSON text when it parses, else `{ text }`); a remote `isError` throws `McpClientError` kind `tool_error`.
- `headers` is a static object or a function called per request; `fetch` is injectable; `timeoutMs` defaults to 30 s; `url` requires https except localhost. Every failure is `McpClientError` with `kind` (`auth | timeout | unavailable | protocol | invalid_response | tool_error | not_found | configuration`) plus `status`/`code` when known. No token is logged or stored.
- `createFakeMcpClient({ name?, tools?, allow?, prefix?, rename?, access?, approve? })` from `@tropicalhub/kit-mcp/testing` has `tools()` from in-memory handlers, `callTool()`, `calls` and `failNext(error)`.

## Testing

`createMcpTestClient(fetch, { url, token })` from `@tropicalhub/kit-mcp/testing` builds the required headers and `_meta`. The tests start a real `Bun.serve` on port 0. `createFakeMcpClient` gives deterministic tools and recorded calls without a server.

## Agent skill

This package ships an agent skill in `skills/tropicalhub-kit-mcp/` (`SKILL.md` with `references/`): mental model, setup that compiles, patterns, pitfalls and tests. Install it with `bunx @tropicalhub/skills install`, which copies the skills of the `@tropicalhub/*` packages installed in `node_modules` into the agent's skills folder. When you change the package's behavior, update the skill too (its snippets are verified against the code). The package also ships `llms.txt`, `llms-full.txt` and this `AGENTS.md`.

## Exports reference

<!-- exports:start (generated by `bun run docs:agents`, do not edit) -->

### `@tropicalhub/kit-mcp`

- `function clientInfoOfSession(sessionId: string | null): McpClientInfo | undefined`: The client a session id of this server carries, for a route beside the MCP endpoint that takes the same credential (a file upload): the `Mcp-Session-Id` header the program sends back.
- `function conformanceProblems(tools: readonly ToolDefinition[]): string[]`: What assistants ask a tool to declare: a title, and the hints that decide when they stop to ask the person.
- `function createMcpServer<Context extends ToolContext`
- `const DEFAULT_MCP_LIMITS: McpLimits`
- `const ErrorCode`
- `function iconProblems(icons: readonly ToolIcon[], where: string): string[]`: The problems of a list of icons, each saying what to change.
- `interface JsonRpcError`
- `const LEGACY_VERSIONS`
- `interface McpClientInfo`: The `Implementation` a client declares.
- `type McpConformance`: What to do when a tool lacks a title or a hint the assistants ask for: `warn` keeps the server up, `error` refuses to boot.
- `interface McpConnection`: What tells the address a request came from: the server `Bun.serve` hands to its `fetch`.
- `interface McpIcon extends ToolIcon`: An icon of the server.
- `interface McpLimits`
- `interface McpPresentation`: What a person sees of the server in an assistant's list of connectors.
- `interface McpPrincipal`: Who is calling, as the auth hook resolved it.
- `interface McpServer`
- `interface McpServerInfo`: The server's identity in `initialize` and `_meta`: the fields grow with the revision (see `serverInfoFor`).
- `interface McpServerOptions<Context extends ToolContext`
- `interface McpTool`
- `interface McpToolResult`
- `const MODERN_VERSION`
- `function presentationProblems(presentation: McpPresentation): string[]`: The problems of a presentation, empty when it is fine.
- `function protectedResourceMetadata(`: The JSON document of RFC 9728 for one resource.
- `interface ProtectedResourceMetadata`
- `function resourceMetadataUrl(resource: string): string`: Where RFC 9728 places the metadata of `resource`: the well-known suffix goes between the host and the path.
- `function serveMcp<Context extends ToolContext`: Convenience: serves the MCP endpoint on its own `Bun.serve` (port 0 picks a free one).
- `const SUPPORTED_VERSIONS: readonly string[]`

### `@tropicalhub/kit-mcp/client`

- `function createMcpClient(options: McpClientOptions): McpClient`
- `interface McpClient`
- `class McpClientError extends Error`
- `type McpClientErrorKind`
- `interface McpClientOptions extends ToolMappingOptions`
- `type McpHeaders`: Static headers, or a function read at every request so a rotated token needs no restart.
- `interface ToolMappingOptions`

### `@tropicalhub/kit-mcp/testing`

- `function createFakeMcpClient(options: FakeMcpClientOptions`: Deterministic in-memory MCP client: exposes raw-like tools as `ToolDefinition`s and records every call.
- `function createMcpTestClient(`
- `interface FakeMcpClient extends McpClient`
- `interface FakeMcpClientOptions extends ToolMappingOptions`
- `interface FakeMcpTool`
- `interface McpTestClient`: A small modern-era MCP client over `fetch` for tests and examples: builds the headers and `_meta` the spec requires.

<!-- exports:end -->

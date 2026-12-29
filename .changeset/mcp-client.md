---
"@tropicalhub/kit-mcp": minor
---

Added `@tropicalhub/kit-mcp/client`: `createMcpClient` consumes a remote MCP server over Streamable HTTP (modern `server/discover` with legacy `initialize` fallback, session headers, JSON or SSE answers, paginated `tools/list` cached as `ToolDefinition`s), with prefix/rename/allowlist mapping, an `approve` mapper, per-request headers, timeout and typed `McpClientError`. `@tropicalhub/kit-mcp/testing` adds `createFakeMcpClient` with recorded calls and `failNext`.

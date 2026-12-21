---
"@tropicalhub/kit-mcp": minor
"@tropicalhub/kit-tools": minor
---

How an MCP server and its tools present themselves in an assistant.

- `createMcpServer` and `serveMcp` take `presentation: { title, description, websiteUrl, icons }`. It is checked when the server is created, with messages that say the fix (icons are absolute `https` URLs or `data:` URIs, sizes are `"WIDTHxHEIGHT"` or `"any"`, at least one icon is 48x48 or bigger, `light` and `dark` come as a pair). It is sent in `initialize` `serverInfo` and in `_meta` of `server/discover` and `tools/list`, with only the fields the negotiated revision defines: `2025-03-26` gets `name` and `version`, `2025-06-18` adds `title`, `2025-11-25` and `2026-07-28` add `description`, `websiteUrl` and `icons`.
- `defineTool` (kit-tools) takes `title`, `icons` and `annotations` (`readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`), checked at declaration; kit-mcp sends them in `tools/list` (before `2025-06-18` the title travels as `annotations.title`).
- A conformance check at creation: every tool needs a `title` and an explicit `readOnlyHint`, and a tool that is not read-only also declares `destructiveHint` and `idempotentHint`. By default it warns (one message listing each tool and what to add, through `onWarning` or `console.warn`) so a server written before these fields keeps booting; `conformance: "error"` refuses to boot. `conformanceProblems`, `presentationProblems` and `iconProblems` are exported for tests.
- Fix: `outputSchema` in `tools/list` and `structuredContent` in `tools/call` are no longer sent to a client on `2025-03-26` (or one that sends no version header), because that revision does not define them; the answer stays in the text content. `2025-06-18` and later are unchanged.
- The README of kit-mcp has a "Presentation" section with where Claude, Claude Code, ChatGPT/Codex and Grok get the icon and which hints they read. Size budgets rise: kit-mcp 3.7 to 5.3 KB gzip, kit-tools 1.55 to 1.7 KB, kit-ai 9.4 to 9.7 KB (it bundles kit-tools).

# @tropicalhub/kit-tools

## 0.6.0

### Minor Changes

- f0b90a4: `runTool` takes a `signal` and hands it to `execute` as a third argument, `{ signal }` (`ToolExecution`), so a long tool can stop with the caller. Tools that take two arguments need no change.

## 0.5.0

### Minor Changes

- 25b81b4: A tool can refuse on purpose and say why: `throw new ToolRefusal("This project does not exist.")`. `runTool` answers `{ ok: false, reason: "refused", message }` without calling `onError`, `kit-ai` tells the model the message and `kit-mcp` answers it to the client. Any other error still answers `failed` and says nothing. `ToolFailure` gains `"refused"`: a `switch` or `Record` over it that must be exhaustive needs the new case.

## 0.4.0

### Minor Changes

- 4c3de2e: Tools can declare `approve` (`true`, `false` or a predicate over the validated input and context). `kit-ai` pauses before any tool of that step runs and returns `approval_required` with pending approvals and a JSON-serializable `resume`; `resumeAnswer` continues with approve, edit or deny decisions without repeating a paid call or charging twice, and settles only what each attempt spent. `kit-tools` exports `needsApproval` and validates `approve` at boot. `kit-mcp` refuses at boot a registry with an approval-gated tool because MCP has no approval step. `kit-eval` replay reports the loop reason when it stops for approval.

## 0.3.1

### Patch Changes

- 9d6b95a: Fixed: a required property named like something every object inherits (`constructor`, `toString`) counted as present when it was missing.

## 0.3.0

### Minor Changes

- 5f6a0cf: Added: `runTool(..., { onError })` receives what `execute` threw, or the schema problems of an answer that ended in `bad_output` (paths and types, never values). Until now both were dropped, so a tool that broke in production left no trace. What the caller gets does not change.

### Patch Changes

- ba009e9: Security: `isValid` and `checkSchema` looked a field up in `properties` together with what every object inherits, so an input such as `{"__proto__": {...}}` or `{"constructor": {...}}` passed a schema with `additionalProperties: false` and reached `execute` unchecked, where merging it into another object could change its prototype. Such a field is now refused like any other that the schema does not list (`bad_input`, or `bad_output` in an answer).

## 0.2.0

### Minor Changes

- d0e05be: How an MCP server and its tools present themselves in an assistant.

  - `createMcpServer` and `serveMcp` take `presentation: { title, description, websiteUrl, icons }`. It is checked when the server is created, with messages that say the fix (icons are absolute `https` URLs or `data:` URIs, sizes are `"WIDTHxHEIGHT"` or `"any"`, at least one icon is 48x48 or bigger, `light` and `dark` come as a pair). It is sent in `initialize` `serverInfo` and in `_meta` of `server/discover` and `tools/list`, with only the fields the negotiated revision defines: `2025-03-26` gets `name` and `version`, `2025-06-18` adds `title`, `2025-11-25` and `2026-07-28` add `description`, `websiteUrl` and `icons`.
  - `defineTool` (kit-tools) takes `title`, `icons` and `annotations` (`readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`), checked at declaration; kit-mcp sends them in `tools/list` (before `2025-06-18` the title travels as `annotations.title`).
  - A conformance check at creation: every tool needs a `title` and an explicit `readOnlyHint`, and a tool that is not read-only also declares `destructiveHint` and `idempotentHint`. By default it warns (one message listing each tool and what to add, through `onWarning` or `console.warn`) so a server written before these fields keeps booting; `conformance: "error"` refuses to boot. `conformanceProblems`, `presentationProblems` and `iconProblems` are exported for tests.
  - Fix: `outputSchema` in `tools/list` and `structuredContent` in `tools/call` are no longer sent to a client on `2025-03-26` (or one that sends no version header), because that revision does not define them; the answer stays in the text content. `2025-06-18` and later are unchanged.
  - The README of kit-mcp has a "Presentation" section with where Claude, Claude Code, ChatGPT/Codex and Grok get the icon and which hints they read. Size budgets rise: kit-mcp 3.7 to 5.3 KB gzip, kit-tools 1.55 to 1.7 KB, kit-ai 9.4 to 9.7 KB (it bundles kit-tools).

## 0.1.3

### Patch Changes

- 4a84d75: The `AGENTS.md` guide shipped in each package, and the `llms.txt` and `llms-full.txt` generated from it, are now written in English, like the rest of the published text.
- c7ecb73: README: a Performance section with measured numbers (throughput, latency or per-call overhead, and gzip size), the machine, the command to reproduce and the limits of each number.

## 0.1.2

### Patch Changes

- Ship agent skills inside the package (`skills/<name>/SKILL.md`, installed by `bunx th-skills install` from `@tropicalhub/skills`) and add a "For AI agents" section to the README.
- More precise skills: examples import modules without the `.ts` extension, show where each import comes from, and cover the test setup (DOM, shared fake clock, invalid output, replay).

## 0.1.1

### Patch Changes

- New README and metadata

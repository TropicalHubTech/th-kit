# @tropicalhub/kit-mcp

## 0.6.0

### Minor Changes

- 4d99c36: Added `clientInfoOfSession` to the package: a route beside the MCP endpoint that takes the same credential, such as a file upload, reads which program is calling from the `Mcp-Session-Id` header. It is the client's own word and the id is not signed: a label, never proof. Clients on `2026-07-28` have no session.

## 0.5.1

### Patch Changes

- Updated dependencies [f0b90a4]
  - @tropicalhub/kit-tools@0.6.0

## 0.5.0

### Minor Changes

- c7b22f7: - `createContext` is told which application is calling: `call.client` (`name`, `version`, `title`), as the client declares itself. Revision `2026-07-28` sends it on every request; for earlier ones the server answers `initialize` with an `Mcp-Session-Id` that carries it, so nothing is stored. A tool refused with `ToolRefusal` answers `refused: <message>`. `createMcpTestClient` takes `clientInfo`, and `createMcpClient` now sends `clientInfo` and `clientCapabilities` on `2026-07-28` requests too.
  - **Changes behaviour.** The body is read before `authenticate` runs, so access taken back while a body was still arriving no longer gets one more call. The `request` the hook receives is therefore already consumed: a hook that read it through `request.clone()` must use the new second argument, `authenticate(request, { body })`. Hooks that only read headers need no change. A body over the limit now answers `413` before the credential is looked at.

### Patch Changes

- Updated dependencies [25b81b4]
  - @tropicalhub/kit-tools@0.5.0

## 0.4.1

### Patch Changes

- 02ab98b: `server/discover` and `tools/list` answers on the `2026-07-28` revision now carry the `ttlMs` and `cacheScope` hints the spec requires (`0` and `"private"`). A client that validates the result against the schema, like OpenCode, rejected the listing without them and stayed connected with no tools. Legacy revisions get neither field.

## 0.4.0

### Minor Changes

- 12888dc: Added `@tropicalhub/kit-mcp/client`: `createMcpClient` consumes a remote MCP server over Streamable HTTP (modern `server/discover` with legacy `initialize` fallback, session headers, JSON or SSE answers, paginated `tools/list` cached as `ToolDefinition`s), with prefix/rename/allowlist mapping, an `approve` mapper, per-request headers, timeout and typed `McpClientError`. `@tropicalhub/kit-mcp/testing` adds `createFakeMcpClient` with recorded calls and `failNext`.
- 4c3de2e: Tools can declare `approve` (`true`, `false` or a predicate over the validated input and context). `kit-ai` pauses before any tool of that step runs and returns `approval_required` with pending approvals and a JSON-serializable `resume`; `resumeAnswer` continues with approve, edit or deny decisions without repeating a paid call or charging twice, and settles only what each attempt spent. `kit-tools` exports `needsApproval` and validates `approve` at boot. `kit-mcp` refuses at boot a registry with an approval-gated tool because MCP has no approval step. `kit-eval` replay reports the loop reason when it stops for approval.

### Patch Changes

- Updated dependencies [4c3de2e]
  - @tropicalhub/kit-tools@0.4.0

## 0.3.1

### Patch Changes

- 9d6b95a: The count of calls per caller no longer starts over for everybody when more than 10,000 callers show up in a minute: the one seen longest ago leaves, and a caller that keeps calling keeps its count. A call with many schema problems is answered with the first 20 and how many more there are. The body limit counts bytes also when the request declares its length.
- Updated dependencies [9d6b95a]
  - @tropicalhub/kit-tools@0.3.1

## 0.3.0

### Minor Changes

- 80ee585: Anonymous callers are counted by the `x-forwarded-for` entry your proxy added, not by the first one, which the caller could write to get a new allowance at every call. **Migration:** the default is one proxy in front of the server. Behind two (a CDN and a proxy) set `trustedProxyHops: 2`; with none set `0`, which counts the address of the connection (`fetch` accepts the server `Bun.serve` passes it). Servers whose callers all sign in are not affected.
- f6bac7e: Added: `onError(error, { tool? })` receives what a tool threw, a tool that took too long or answered outside its schema, and a failure of `authenticate` or `createContext`. Fixed: a hook that threw made `fetch` reject, and outside production the error page of `Bun.serve` showed its message and source to the caller; the answer is now a JSON-RPC internal error (`-32603`, status 500) without the cause. Migration: nothing is required. These failures are now written with `console.error` unless you pass `onError`; code that wrapped `fetch` in a `try`/`catch` to see them should move to `onError`, because `fetch` no longer rejects.
- 80ee585: A tool that timed out keeps its place in `maxConcurrentCalls` until it really ends, so a slow dependency can no longer pile up unlimited work behind the limit. `createContext` receives `{ signal }` as a third argument, aborted at the timeout: put it in the context and pass it to `fetch` and queries. **To check:** a tool that never ends now takes its place for good, so give the work of your tools a limit of its own or use the signal.

### Patch Changes

- a840ad4: Fixed: the calls-per-minute counters of every caller were in one table that was emptied at 10,000 entries. Anybody sending made-up `x-forwarded-for` addresses could empty it and give each signed-in caller, themselves included, a new `callsPerMinute`. Signed-in callers now have a table of their own.
- Updated dependencies [5f6a0cf]
- Updated dependencies [ba009e9]
  - @tropicalhub/kit-tools@0.3.0

## 0.2.0

### Minor Changes

- 66dc6f8: kit-auth: `@tropicalhub/kit-auth/oauth`, an OAuth 2.1 authorization server for the assistants that connect to an application (an MCP server above all). `defineOAuthServer` serves the discovery documents (RFC 8414 and RFC 9728), client registration by Client ID Metadata Document (with protection against requests to the internal network) or by dynamic registration, `/oauth/authorize` with a signed consent request that the application renders and answers with `decide`, and the token, registration and revocation endpoints. PKCE S256 only, single-use codes, refresh tokens that rotate (a spent one presented again ends the whole grant), tokens stored as hashes and bound to one resource (RFC 8707), strict redirect addresses, RFC 6749 JSON errors and per-network limits. `verifyAccessToken`, `listGrants`, `revokeGrant` and `revokeAllOf` let the application check tokens and show and end grants; `subjectStillActive` is asked at every verification so a person who leaves loses their tokens at once. Memory and Postgres stores (`/oauth/postgres`, tables in `sql/auth.sql`) and a conformance suite (`/oauth/testing`).

  kit-mcp: the 401 can point to the protected resource metadata (`resourceMetadataUrl` and `challengeScope` options, `WWW-Authenticate: Bearer resource_metadata="..."`, `error="invalid_token"` when a token was sent), and `resourceMetadataUrl` and `protectedResourceMetadata` build the address and the RFC 9728 document.

  kit-auth: `isAllowedOrigin` and every state-changing route now also read Fetch Metadata, as the OWASP CSRF cheat sheet recommends: when `Sec-Fetch-Site` is `cross-site` or `none` the request is refused with `origin_not_allowed`; `same-site` and `same-origin` go on to the exact `Origin` list, which keeps sibling hosts apart and lets an API on another origin of the same site work. Without the header the `Origin` check is exactly as before. The OAuth endpoints take no cookie and do not go through it.

  kit-auth OAuth server hardening: the document of a client is fetched through one lookup whose answer is the address the socket connects to (no DNS rebinding), every address must be public (IPv6 by allowlist, IPv4 written inside IPv6 decoded), document reads have their own rate limit and a cap in flight, and the app is always told the same thing when it cannot be verified. `purgeOAuth(store)` for a job; registered apps nobody allowed are purged after a week and are the only ones the cap counts. `impliedScopes`, a consent request answered once, bodies bounded before they are read, an `onGrant` that fails closed, `invalid_client` as `400` unless credentials were sent, `frame-ancestors 'none'` on `/oauth/authorize`, and `rateLimiter` for limits shared by several processes.

  kit-auth OAuth server, second round: `allowClientIds` (exact `client_id` URLs) beside `allowHosts`; a client document host that is down answers `temporarily_unavailable`, not `invalid_client`; registered apps keep the network that registered them, one network holds at most `maxUnusedAppsPerNetwork` (20) that nobody allowed and a full table evicts the oldest unused one that is at least an hour old, so registration cannot lock others out; `createGrant` refuses (`invalid_client`) when the app was purged meanwhile; consent ticket and sign-in return path are bounded; an injectable limiter that rejects or answers a non-number refuses and is reported; a grant that `onGrant` could not record is revoked with reason `not_recorded` (`onRevoke` is told) and a failing revoke is reported loudly. Store interface: `OAuthClientRecord.network`, `countUnusedRegisteredClients(network?)`, `evictUnusedRegisteredClients(olderThan, count, network?)`, `createGrant` returns a boolean; `sql/auth.sql` adds `kit_auth_oauth_clients.network` (idempotent).

- d0e05be: How an MCP server and its tools present themselves in an assistant.

  - `createMcpServer` and `serveMcp` take `presentation: { title, description, websiteUrl, icons }`. It is checked when the server is created, with messages that say the fix (icons are absolute `https` URLs or `data:` URIs, sizes are `"WIDTHxHEIGHT"` or `"any"`, at least one icon is 48x48 or bigger, `light` and `dark` come as a pair). It is sent in `initialize` `serverInfo` and in `_meta` of `server/discover` and `tools/list`, with only the fields the negotiated revision defines: `2025-03-26` gets `name` and `version`, `2025-06-18` adds `title`, `2025-11-25` and `2026-07-28` add `description`, `websiteUrl` and `icons`.
  - `defineTool` (kit-tools) takes `title`, `icons` and `annotations` (`readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`), checked at declaration; kit-mcp sends them in `tools/list` (before `2025-06-18` the title travels as `annotations.title`).
  - A conformance check at creation: every tool needs a `title` and an explicit `readOnlyHint`, and a tool that is not read-only also declares `destructiveHint` and `idempotentHint`. By default it warns (one message listing each tool and what to add, through `onWarning` or `console.warn`) so a server written before these fields keeps booting; `conformance: "error"` refuses to boot. `conformanceProblems`, `presentationProblems` and `iconProblems` are exported for tests.
  - Fix: `outputSchema` in `tools/list` and `structuredContent` in `tools/call` are no longer sent to a client on `2025-03-26` (or one that sends no version header), because that revision does not define them; the answer stays in the text content. `2025-06-18` and later are unchanged.
  - The README of kit-mcp has a "Presentation" section with where Claude, Claude Code, ChatGPT/Codex and Grok get the icon and which hints they read. Size budgets rise: kit-mcp 3.7 to 5.3 KB gzip, kit-tools 1.55 to 1.7 KB, kit-ai 9.4 to 9.7 KB (it bundles kit-tools).

### Patch Changes

- Updated dependencies [d0e05be]
  - @tropicalhub/kit-tools@0.2.0

## 0.1.3

### Patch Changes

- 4a84d75: The `AGENTS.md` guide shipped in each package, and the `llms.txt` and `llms-full.txt` generated from it, are now written in English, like the rest of the published text.
- 7483de2: A request with a `Content-Length` is now read in one call instead of chunk by chunk, which removes most of the server CPU the kit spent per request. The size cap is unchanged: a declared length over the limit is refused before reading, a body longer than it declared is refused after, and a body without a length is still capped while it streams.
- c7ecb73: README: a Performance section with measured numbers (throughput, latency or per-call overhead, and gzip size), the machine, the command to reproduce and the limits of each number.
- Updated dependencies [4a84d75]
- Updated dependencies [c7ecb73]
  - @tropicalhub/kit-tools@0.1.3

## 0.1.2

### Patch Changes

- Ship agent skills inside the package (`skills/<name>/SKILL.md`, installed by `bunx th-skills install` from `@tropicalhub/skills`) and add a "For AI agents" section to the README.
- More precise skills: examples import modules without the `.ts` extension, show where each import comes from, and cover the test setup (DOM, shared fake clock, invalid output, replay).
- Updated dependencies
  - @tropicalhub/kit-tools@0.1.2

## 0.1.1

### Patch Changes

- New README and metadata
- Updated dependencies
  - @tropicalhub/kit-tools@0.1.1

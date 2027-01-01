---
"@tropicalhub/kit-mcp": minor
---

- `createContext` is told which application is calling: `call.client` (`name`, `version`, `title`), as the client declares itself. Revision `2026-07-28` sends it on every request; for earlier ones the server answers `initialize` with an `Mcp-Session-Id` that carries it, so nothing is stored. A tool refused with `ToolRefusal` answers `refused: <message>`. `createMcpTestClient` takes `clientInfo`, and `createMcpClient` now sends `clientInfo` and `clientCapabilities` on `2026-07-28` requests too.
- **Changes behaviour.** The body is read before `authenticate` runs, so access taken back while a body was still arriving no longer gets one more call. The `request` the hook receives is therefore already consumed: a hook that read it through `request.clone()` must use the new second argument, `authenticate(request, { body })`. Hooks that only read headers need no change. A body over the limit now answers `413` before the credential is looked at.

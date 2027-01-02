---
"@tropicalhub/kit-mcp": minor
---

Added `clientInfoOfSession` to the package: a route beside the MCP endpoint that takes the same credential, such as a file upload, reads which program is calling from the `Mcp-Session-Id` header. It is the client's own word and the id is not signed: a label, never proof. Clients on `2026-07-28` have no session.

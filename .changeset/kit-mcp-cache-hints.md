---
"@tropicalhub/kit-mcp": patch
---

`server/discover` and `tools/list` answers on the `2026-07-28` revision now carry the `ttlMs` and `cacheScope` hints the spec requires (`0` and `"private"`). A client that validates the result against the schema, like OpenCode, rejected the listing without them and stayed connected with no tools. Legacy revisions get neither field.

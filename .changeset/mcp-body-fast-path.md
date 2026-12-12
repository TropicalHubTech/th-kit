---
"@tropicalhub/kit-mcp": patch
---

A request with a `Content-Length` is now read in one call instead of chunk by chunk, which removes most of the server CPU the kit spent per request. The size cap is unchanged: a declared length over the limit is refused before reading, a body longer than it declared is refused after, and a body without a length is still capped while it streams.

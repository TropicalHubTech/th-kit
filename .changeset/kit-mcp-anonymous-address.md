---
"@tropicalhub/kit-mcp": minor
---

Anonymous callers are counted by the `x-forwarded-for` entry your proxy added, not by the first one, which the caller could write to get a new allowance at every call. **Migration:** the default is one proxy in front of the server. Behind two (a CDN and a proxy) set `trustedProxyHops: 2`; with none set `0`, which counts the address of the connection (`fetch` accepts the server `Bun.serve` passes it). Servers whose callers all sign in are not affected.

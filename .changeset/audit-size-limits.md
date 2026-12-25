---
"@tropicalhub/kit-audit": patch
---

`createAuditRouteHandler` refuses a body whose declared size is over the limit before reading it. The NDJSON file transport counts bytes when it decides to rotate, so accented text no longer passes `maxBytes`.

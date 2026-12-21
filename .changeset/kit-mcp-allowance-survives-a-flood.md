---
"@tropicalhub/kit-mcp": patch
---

Fixed: the calls-per-minute counters of every caller were in one table that was emptied at 10,000 entries. Anybody sending made-up `x-forwarded-for` addresses could empty it and give each signed-in caller, themselves included, a new `callsPerMinute`. Signed-in callers now have a table of their own.

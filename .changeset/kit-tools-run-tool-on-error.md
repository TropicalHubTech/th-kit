---
"@tropicalhub/kit-tools": minor
---

Added: `runTool(..., { onError })` receives what `execute` threw, or the schema problems of an answer that ended in `bad_output` (paths and types, never values). Until now both were dropped, so a tool that broke in production left no trace. What the caller gets does not change.

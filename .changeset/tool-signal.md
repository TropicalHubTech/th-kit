---
"@tropicalhub/kit-tools": minor
---

`runTool` takes a `signal` and hands it to `execute` as a third argument, `{ signal }` (`ToolExecution`), so a long tool can stop with the caller. Tools that take two arguments need no change.

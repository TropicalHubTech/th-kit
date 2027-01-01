---
"@tropicalhub/kit-tools": minor
"@tropicalhub/kit-ai": patch
---

A tool can refuse on purpose and say why: `throw new ToolRefusal("This project does not exist.")`. `runTool` answers `{ ok: false, reason: "refused", message }` without calling `onError`, `kit-ai` tells the model the message and `kit-mcp` answers it to the client. Any other error still answers `failed` and says nothing. `ToolFailure` gains `"refused"`: a `switch` or `Record` over it that must be exhaustive needs the new case.

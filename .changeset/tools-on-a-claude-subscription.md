---
"@tropicalhub/kit-ai": minor
---

`@tropicalhub/kit-ai` runs the host's tools on a Claude subscription. `runToolLoop` and `answer` take the same tool declarations on either connection: the `claude` binary holds the loop and asks the host process for each tool over its own stdin and stdout (no port and no token), with built-in tools off and no settings, skills, memory or MCP of the machine.

- `runToolLoop`: `maxToolCalls`, `maxTokens` and `onToolStart`, on both connections (`AnswerDeps` takes `onToolStart` too).
- New in the public types: `CallOptions.toolHost` (`ToolHost`), `CompletionResult.steps`, `AiProviderError.spent`, `ToolLimitError`, `ClaudeSubscriptionOptions.toolRunTimeoutMs`.
- `/claude-fake`: `fakeToolCall` plays a run with tools; `FakeRun` says the `pid`, the tools listed and what the host answered.

- `runToolLoop`: `maxToolResultChars` raises the limit of a tool result (4,000 characters by default), on both connections; `estimateLoopCostMicros` takes the same number.
- Tools get the signal of the caller (`execute`'s third argument), and on a subscription also the one of the deadline; a subagent tool stops with its caller.
- No tool starts once that signal has aborted, on either connection: it is recorded as `failed`.

**Changes behaviour:**

- A request with tools that reaches a subscription through the loop used to be refused (`unavailable`), so a router or a fallback sent it to the next connection. It now runs on the subscription. It is still refused when a tool declares `approve`, when a middleware has `beforeModel` or when `messages` already hold tool calls.
- A tool result over the limit is now `bad_output` in `toolRuns`, `onToolRun` and `afterTool` too, not only for the model.

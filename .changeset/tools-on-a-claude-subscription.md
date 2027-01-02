---
"@tropicalhub/kit-ai": minor
---

`@tropicalhub/kit-ai` runs the host's tools on a Claude subscription. `runToolLoop` and `answer` take the same tool declarations on either connection: the `claude` binary holds the loop and asks the host process for each tool over its own stdin and stdout (no port and no token), with built-in tools off and no settings, skills, memory or MCP of the machine.

- `runToolLoop`: `maxToolCalls`, `maxTokens` and `onToolStart`, on both connections (`AnswerDeps` takes `onToolStart` too).
- New in the public types: `CallOptions.toolHost` (`ToolHost`), `CompletionResult.steps`, `AiProviderError.spent`, `ToolLimitError`, `ClaudeSubscriptionOptions.toolRunTimeoutMs`.
- `/claude-fake`: `fakeToolCall` plays a run with tools; `FakeRun` says the `pid`, the tools listed and what the host answered.

**Changes behaviour:** a request with tools that reaches a subscription through the loop used to be refused (`unavailable`), so a router or a fallback sent it to the next connection. It now runs on the subscription, unless a tool declares `approve`.

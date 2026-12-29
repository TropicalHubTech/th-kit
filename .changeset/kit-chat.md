---
"@tropicalhub/kit-chat": minor
"@tropicalhub/kit-ai": patch
---

Added `@tropicalhub/kit-chat`: conversations around a Kit AI assistant with an owner-scoped store (memory and Postgres), idempotent turns by reference, persisted pending tool approvals with `decide`, adapter channel bindings (`channel`/`channelRef`), web SSE and AG-UI transport with disconnect cancellation, a framework-free client/controller, thin React hooks, a scriptable fake client and a store conformance suite. `kit-ai` now forwards `onToolRun` through `AnswerDeps` on `answer` and `resumeAnswer`.

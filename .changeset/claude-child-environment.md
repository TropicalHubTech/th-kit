---
"@tropicalhub/kit-ai": minor
---

`createClaudeSubscriptionProvider` takes `environment(request)`: further variables for the `claude` child, for what the binary reads from its environment (for example how long it keeps a prompt in the cache). The fixed environment, the token and the isolated directories come after them and always win.

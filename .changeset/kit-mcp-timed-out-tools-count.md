---
"@tropicalhub/kit-mcp": minor
---

A tool that timed out keeps its place in `maxConcurrentCalls` until it really ends, so a slow dependency can no longer pile up unlimited work behind the limit. `createContext` receives `{ signal }` as a third argument, aborted at the timeout: put it in the context and pass it to `fetch` and queries. **To check:** a tool that never ends now takes its place for good, so give the work of your tools a limit of its own or use the signal.

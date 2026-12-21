---
"@tropicalhub/kit-mcp": minor
---

Added: `onError(error, { tool? })` receives what a tool threw, a tool that took too long or answered outside its schema, and a failure of `authenticate` or `createContext`. Fixed: a hook that threw made `fetch` reject, and outside production the error page of `Bun.serve` showed its message and source to the caller; the answer is now a JSON-RPC internal error (`-32603`, status 500) without the cause. Migration: nothing is required. These failures are now written with `console.error` unless you pass `onError`; code that wrapped `fetch` in a `try`/`catch` to see them should move to `onError`, because `fetch` no longer rejects.

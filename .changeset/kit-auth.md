---
"@tropicalhub/kit-auth": minor
---

New `@tropicalhub/kit-auth`: declarative login and sessions for Bun. E-mailed one-time codes bound to the asking browser, argon2id passwords with reset by code, revocable sessions with sliding and absolute expiry, "sign out everywhere" through an account epoch, request limits per address and network where a browser that signed in before cannot be crowded out by strangers, `Bun.serve` routes with `__Host-` cookies and Origin check, a framework-free browser client, React hooks, memory and Postgres stores and `runAuthConformance`. `verifyPassword` and `openSession` let an application keep a second factor of its own.

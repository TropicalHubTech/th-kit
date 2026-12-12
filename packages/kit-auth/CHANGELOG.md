# @tropicalhub/kit-auth

## 0.1.0

### Minor Changes

- 379d852: New `@tropicalhub/kit-auth`: declarative login and sessions for Bun. E-mailed one-time codes bound to the asking browser, argon2id passwords with reset by code, revocable sessions with sliding and absolute expiry, "sign out everywhere" through an account epoch, request limits per address and network, with a daily budget of failed guesses, where a browser that signed in before cannot be crowded out by strangers, `Bun.serve` routes with `__Host-` cookies and Origin check, a framework-free browser client, React hooks, memory and Postgres stores and `runAuthConformance`. A first password needs a reset code. `verifyPassword`, `openSession` and `signInRoutes: false` let an application keep a second factor of its own.

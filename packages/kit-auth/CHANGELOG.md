# @tropicalhub/kit-auth

## 0.1.1

### Patch Changes

- dccf712: Timings measured again after the security fixes, on the same machine. A code request got slower: p50 from 3.4 ms to 5.1 ms, p99 from 4.4 ms to 6.5 ms, and from 290 to 194 per second one at a time, mostly because it now commits three transactions instead of two (the new one counts the hourly mail ceiling). `authenticate` did not change beyond run-to-run noise (p50 103 µs on Postgres, 1.2 µs on the memory store). Documentation only, no code change.

## 0.1.0

### Minor Changes

- 379d852: New `@tropicalhub/kit-auth`: declarative login and sessions for Bun. E-mailed one-time codes bound to the asking browser, argon2id passwords with reset by code, revocable sessions with sliding and absolute expiry, "sign out everywhere" through an account epoch, request limits per address and network, with a daily budget of failed guesses, where a browser that signed in before cannot be crowded out by strangers, `Bun.serve` routes with `__Host-` cookies and Origin check, a framework-free browser client, React hooks, memory and Postgres stores and `runAuthConformance`. A first password needs a reset code. `verifyPassword`, `openSession` and `signInRoutes: false` let an application keep a second factor of its own.

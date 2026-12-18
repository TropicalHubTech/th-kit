---
name: tropicalhub-kit-auth
description: Guides correct use of @tropicalhub/kit-auth, declarative login and sessions for Bun (defineAuth, createAuthRoutes from @tropicalhub/kit-auth/http, createPostgresAuthStore from /postgres, createAuthClient and createFakeAuthClient from /client, AuthProvider and useAuth from /react, runAuthConformance from /testing). Use when the user asks for login, sign in, sign out, sessions, session cookies, one-time codes or OTP by e-mail, passwordless login, passwords, password reset, sign out everywhere, rate limiting of login, account enumeration, CSRF or Origin checks on login routes, or when code imports @tropicalhub/kit-auth. Also use to move an existing hand-written login to the kit and to test it with the fakes.
---

# @tropicalhub/kit-auth

Login is a declaration: `defineAuth({ secret, store, accounts, methods, deliverCode })`. Runtime is Bun. Users, roles, registration and second factor stay in the application (invitation tokens have an optional piece, `defineInvitations` from `/invitations`); the kit owns codes, passwords, sessions, limits, routes and the client state.

## Steps

1. Add an integer `epoch` column (default 0) to the accounts table and apply `sql/auth.sql`.
2. Implement `accounts.findByEmail / findById / bumpEpoch`; with passwords, `storage.findByEmail / save`.
3. Queue the e-mail in `deliverCode` (`codeId` is the idempotency key).
4. Mount `createAuthRoutes(auth, { origins, clientIp: { trustedProxyHops } })` in `Bun.serve`.
5. On the web, `createAuthClient()` with `AuthProvider` and `useAuth`.

## Right patterns

- Count the proxies in front of Bun and write that number in `trustedProxyHops`. Too high lets visitors pick their address; too low puts everybody behind the proxy in one limit.
- Protect your own state-changing routes with `http.isAllowedOrigin(request)` before `http.authenticate(request)`.
- Call `auth.endAllSessions(id)` when an account is disabled, loses access or changes e-mail.
- To sign out a request you already authenticated behind your own routes, `auth.signOutSession(session.sessionId)`.
- When a few codes an hour is not enough, raise `limits.codesPerHour` together with `limits.codesPerHourPerNetwork`, so that one sender cannot take the whole hour.
- Choose the screen text from `error.code`, not from the message.
- On your own transport, keep `knownBrowser.token` past sign-out and send it back: it is what keeps a crowd of strangers from using up the owner's limit.
- On `invalid_code`, offer a new code: the first try of a new one is never held back by strangers' guesses.
- Give your support staff `auth.forgetLimits(email)`, behind your own admin check.

## Pitfalls

- A browser that never signed in gets only a few codes a day while somebody keeps asking for the address, and none while about 26 places a day do. A larger crowd can also spend the password budget, which stays spent up to a day after they stop. No setting removes this: it is the price of not mailing an inbox without end.
- `codes.digits` starts at 7: with the default budget, 7 digits allow `codesPerHour` up to 5.
- The routes of `createAuthRoutes` sign in after one proof. With a second factor, pass `signInRoutes: false` and write sign-in and reset with `http.route`, `verifyPassword`, your step, `openSession` and `http.signedIn`.
- `setPassword` cannot create a first password: on `code_required`, call `requestPasswordReset` and `resetPassword`.
- Store addresses as `normalizeEmail` answers them, or nobody with another form can sign in.
- Tests that use the fakes declare `allowFakes: true`. `createFakeAuthClient({ hasPassword: false })` shows the `code_required` screen.
- Sending the e-mail inline in `deliverCode` still runs after the answer, but a failure is then lost: queue it.
- Do not answer "no account with this address" anywhere, including registration screens next to the login.
- The default hasher reads what `Bun.password` reads (argon2 and bcrypt). Scrypt, peppered or custom hashes need `methods.password.hasher`.
- Changing `secret` drops pending codes and limit counters. Sessions survive.
- A memory store lives in one process: use Postgres as soon as there are two.

## Test

Use `createMemoryAuthStore`, `createMemoryAccounts`, `createFakeDelivery` (`codeFor(email)`) and `createFakeHasher` on the server, and `createFakeAuthClient` in screens. A store of your own runs `runAuthConformance` from `/testing`.

Full reference: `node_modules/@tropicalhub/kit-auth/llms-full.txt`. Moving an existing login: `references/adopting.md`.

---
name: tropicalhub-kit-auth
description: Guides correct use of @tropicalhub/kit-auth, declarative login and sessions for Bun (defineAuth, createAuthRoutes from @tropicalhub/kit-auth/http, createPostgresAuthStore from /postgres, createAuthClient and createFakeAuthClient from /client, AuthProvider and useAuth from /react, runAuthConformance from /testing, defineSaml and createSamlRoutes from /saml, defineOAuthServer from /oauth, createQuickSignInRoutes from /quick-sign-in, useQuickSignIn from /quick-sign-in/react, createAccessCode from /access-code, useAccessCode from /access-code/react). Use when the user asks for login, sign in, sign out, sessions, session cookies, one-time codes or OTP by e-mail, passwordless login, passwords, password reset, sign out everywhere, rate limiting of login, account enumeration, single sign-on or SSO, SAML, OAuth for an MCP server or an assistant (Claude custom connector, authorization server, PKCE, consent screen, connected apps), access code or shared password in front of a staging or test host, ACS URL, entity ID, Microsoft Entra ID or Google Workspace login, CSRF or Origin checks on login routes, quick sign-in or sign in as another user on localhost and test environments, a screen stuck loading after another person signs in, or when code imports @tropicalhub/kit-auth. Also use to move an existing hand-written login to the kit and to test it with the fakes.
---

# @tropicalhub/kit-auth

Login is a declaration: `defineAuth({ secret, store, accounts, methods, deliverCode })`. Runtime is Bun. Users, roles, registration and second factor stay in the application (optional pieces: invitation tokens, `defineInvitations` from `/invitations`, and SAML single sign-on, `defineSaml` from `/saml`); the kit owns codes, passwords, sessions, limits, routes and the client state.

## Steps

1. Add an integer `epoch` column (default 0) to the accounts table and apply `sql/auth.sql`.
2. Implement `accounts.findByEmail / findById / bumpEpoch`; with passwords, `storage.findByEmail / save`.
3. Queue the e-mail in `deliverCode` (`codeId` is the idempotency key).
4. Mount `createAuthRoutes(auth, { origins, clientIp: { trustedProxyHops } })` in `Bun.serve`.
5. On the web, `createAuthClient()` with `AuthProvider` and `useAuth`.

## Single sign-on

1. `bun add @node-saml/node-saml@^5.2.0 @xmldom/xmldom@^0.8.15` and apply `sql/auth.sql`.
2. Give the provider's administrator the `entityId` and the `acsUrl` (ending in `/acs`); ask for the e-mail as the Name ID and for the metadata file back.
3. `defineSaml({ entityId, acsUrl, identityProvider: readIdentityProviderMetadata(xml), emailDomains, store })`, then mount `createSamlRoutes(saml, { signIn, failurePage, allow, onError }).routes` and link the button to `loginPath`.
4. In `signIn`, find the account by `identity.email` and open its session, or throw `new SamlError("no_account")`. Whether a person without an account gets one is a business rule: ask.

Pitfalls: anything in front that redirects `POST /auth/saml/acs` (a login wall, a trailing slash rule) breaks every sign-in; `failurePage` must be a page that does not start a sign-in by itself, or a refused person goes round for ever; certificates of the provider expire, so agree on who sends the new metadata.

## Access code for a test host

1. `createAccessCode({ code, secret, origins, clientIp, open })` from `/access-code`, only when the variable with the code is set; never in production.
2. Wrap both halves of `Bun.serve`: `routes: { ...access.routes, ...access.protect(routes) }` and `fetch: access.protectFetch(handle)`. A WebSocket upgraded inside `handle` is covered. In a handler neither can wrap, `access.requirePass(request)`.
3. Draw the page at `/access-code` with `createAccessCodeClient` and `useAccessCode`, on the same origin as the application, and list in `open` only what it needs to be drawn and what programs call with their own credentials (every method and upgrade pass there; in Next.js `/_next/static/`, never `/_next/`).
4. Handle `401` `access_code_required` in the app by opening that page.

It is a door, not a login: it does not replace sessions, roles or the Origin check of your own routes and socket.

## Quick sign-in for tests

1. `createQuickSignInRoutes(auth, http, { place, people, findAccount, record })` from `/quick-sign-in`, mounted beside `http.routes`; log `quick.warning` at every start.
2. `isDevelopment` comes from the development launcher. Never derive it from `NODE_ENV` alone: the real application on somebody's machine is not development.
3. On a test host set the variable to the host name itself, and pass `accessGate` (`access.isUnlocked`), which says at every request whether it passed the access code. Never set it in production: the application refuses to start.
4. Draw the list with `createQuickSignInClient` and `useQuickSignIn`; show nothing when `status` is `off`.
5. Whenever the person changes, by any way in or out, open a new document (`openFreshOnPersonChange` or `openFreshDocument` from `/client`), never the router.

## OAuth for assistants (MCP)

Use `defineOAuthServer` from `@tropicalhub/kit-auth/oauth` when people should connect an assistant (Claude, for example) to your MCP server by pasting its URL and clicking Allow, with no key to copy. Keys remain for terminals and scripts.

1. Apply `sql/auth.sql`; `createPostgresOAuthStore(sql)` from `/oauth/postgres`.
2. `defineOAuthServer({ issuer, resources: [mcpUrl], scopes, secret, store, currentSubject, redirectToSignIn, renderConsent, subjectStillActive, onGrant, onRevoke, trustedProxyHops })`; mount `oauth.routes` beside yours.
3. Write the consent page: it receives `ticket` and shows `oauth.describe(...)` (name, `client.host`, `redirectHost`, scopes, and when `redirectAppScheme` is set, that the answer opens an application on this device) with Allow and Cancel; the route behind them checks the session and the Origin and calls `oauth.decide(...)`, then redirects to `redirectTo`.
4. In the MCP door, `authenticate` calls `oauth.verifyAccessToken(request, { resource })`; pass `resourceMetadataUrl: oauth.resourceMetadataUrl()` and `challengeScope: oauth.challengeScope` to `createMcpServer` so the 401 points to the discovery documents.
5. If the application has a gate in front (an access code), the documents and the token, registration and revocation endpoints must pass it without a session: the assistant's servers call them.
6. Show `listGrants(subject)` to the person and let them `revokeGrant`. Call `revokeAllOf(subject)` when they leave: it also voids a code an app was given and has not exchanged yet.

7. A native app that comes back to its own scheme needs `clientRegistration: { dynamic: { appSchemes: ["cursor"] } }`; name only the ones you expect.
8. In `onError: (error, { fault }) => ...`, alert on `fault === "server"`; `client` is anybody sending a bad document or a broken request.

An error in an authorization request is not redirected to an address nobody vouched for: the person gets a page with a link (`renderRedirectError` to write your own). Localhost, and documents named by `allowClientIds` or `allowHosts`, are redirected as usual.

Pitfalls: a scope's meaning is checked by you at every call, from `token.scopes`, never assumed; the app's name is self-asserted, so show the host beside it; `issuer` and `resources` must be the public origin and URL exactly as people enter them; Claude reaches only the default HTTPS port.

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

For single sign-on, `createFakeIdentityProvider` from `/saml/testing` answers like a real provider and can break each rule on purpose. Use `createMemoryAuthStore`, `createMemoryAccounts`, `createFakeDelivery` (`codeFor(email)`) and `createFakeHasher` on the server, and `createFakeAuthClient` in screens. A store of your own runs `runAuthConformance` from `/testing`.

Full reference: `node_modules/@tropicalhub/kit-auth/llms-full.txt`. Moving an existing login: `references/adopting.md`.

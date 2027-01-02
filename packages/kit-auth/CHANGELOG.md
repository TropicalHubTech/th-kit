# @tropicalhub/kit-auth

## 0.6.0

### Minor Changes

- 99af8d9: Access code for a test host on the internet: `@tropicalhub/kit-auth/access-code` asks one shared code before any screen, API, sign-in or WebSocket. Everything is closed but the paths declared open; a navigation goes to your code page with a `next` of the same origin, anything else gets `401` `access_code_required`. `createAccessCode` gives the route that takes the code, `protect` and `protectFetch` for `Bun.serve`, `requirePass` for a handler of your own, and `isUnlocked`, which is the `accessGate` of the quick sign-in. The pass is a signed cookie derived from the code, so a new code ends every pass and nothing is stored, and wrong codes are limited per network, per IPv6 `/48` and for the whole process. `/access-code/client` and `/access-code/react` give the screen the sending, the wait and the way on, with no visuals, and `createFakeAccessCodeClient` is in `/testing`. It is a door for a test place, not a login: never use it in production.

## 0.5.0

### Minor Changes

- 15fd0ac: `@tropicalhub/kit-auth/oauth`:

  - **Changes behaviour.** An error in an authorization request (bad `scope`, `resource`, `response_type` or PKCE, an inactive account) is no longer redirected by itself to an address nobody vouched for, which made the server an open redirector for anybody who registered one (RFC 9700 section 4.11.2). The person gets a `400` page with a link and goes only if they click it; `renderRedirectError` replaces the page. Redirected as before: localhost, and apps whose metadata document is named by `allowClientIds` or `allowHosts`. A correct app with an `https` address still receives the same error, after that click.
  - `onError` is told whose fault it is: `onError(error, { fault })`, `"client"` for what a request named or sent (a wrong or unreachable metadata document, a body that broke off) and `"server"` for a store, hook, limiter or the kit. A hook with one argument works as before. A token or registration body that breaks off now answers `400` instead of `503`.
  - `clientRegistration.dynamic.appSchemes` lets registered native apps use their own scheme (`cursor://...`, RFC 8252). Off by default, matched exactly, never from a metadata document. `ConsentDetails` gains `redirectAppScheme`, and for such an address `redirectHost` is `scheme://`.

## 0.4.3

### Patch Changes

- 989343d: The React entry points start with the `"use client"` directive so Next.js App Router components can import the hooks directly from the package subpath.

## 0.4.2

### Patch Changes

- fde778f: `readIdentityProviderMetadata` accepts the metadata of Keycloak, which always announces signed requests even when the registration of the application does not ask for them.

## 0.4.1

### Patch Changes

- Published from GitHub Actions with npm provenance, so the origin of the package can be verified. No change in behaviour.

## 0.4.0

### Minor Changes

- c6e51c6: Quick sign-in, to test with several accounts: `@tropicalhub/kit-auth/quick-sign-in` signs in as anybody with one click, only where it is allowed. `createQuickSignInRoutes` is on for a developer on their own machine (requests that came through a tunnel or a proxy get 404), or on a test host that asked for it by its own name, over https and behind an access gate that is asked at every request. Anywhere else the routes do not exist, and a request for it that does not fit, such as a variable copied into production, refuses to start. The session is the one of the normal sign-in, an inactive account gets none, and every entry goes to your `record` marked `quick`. `/quick-sign-in/client` and `/quick-sign-in/react` give the screen the list, the search, the refusals and the click, with no visuals.

  A new document whenever the person changes: `openFreshOnPersonChange`, `openFreshDocument` and `isLeavingDocument` in `/client`. Navigating inside the same document after another person signed in could leave them on a screen that never finished loading. The snapshot of the client gains `changedBy`, the action whose answer made its state, and `createAuthRoutes` answers its `basePath`.

## 0.3.2

### Patch Changes

- c803219: An OAuth authorization code presented twice at the same moment now gives tokens to nobody. Before, a second presentation that arrived while the first was still writing its grant was refused, but the grant of the first one stood. No table changes: the Postgres store marks such a code in the `grant_id` column it already has. `runOAuthStoreConformance` checks the rule, so a store of your own must refuse `createGrant` for a code that `takeCode` already reported as reused.
- dfa5b0d: On Postgres, the purge and the eviction of unused OAuth apps no longer remove an app that a person is allowing at that moment. Before, the new grant could be left without its app, which was then refused with `invalid_client` at its next token refresh. No table changes.
- b270210: A password reset now voids the other codes of the account, so of two resets made at the same moment with two codes only one succeeds and the other answers `invalid_code`. Before, the second one could still replace the password just set and end its session. A password change made from a session still never stops a reset by code.
- 09c5c13: `oauth.revokeAllOf` also voids the authorization codes the person's apps were given and had not exchanged, and ends a grant being written at that very moment. Before, an app could still connect for up to a minute after the person was revoked. **For a store of your own:** `revokeGrantsOf` must do the same; `runOAuthStoreConformance` has two new rules for it. No table changes.
- 951cfee: Invitations issued for one account at the same moment now leave exactly one that opens; before, all of them did. The stores of the kit do it in the new optional `InvitationStore.replaceFor`, one transaction with a lock per account. A store of your own keeps working without it, as before, and gains the guarantee by adding it; no table changes.

## 0.3.1

### Patch Changes

- e974237: An app whose registration lists grant types this server never issues, such as Claude's `urn:ietf:params:oauth:grant-type:jwt-bearer`, is no longer refused. Those grant types are ignored, because the token endpoint only answers `authorization_code` and `refresh_token`. A registration must still include `authorization_code`.

## 0.3.0

### Minor Changes

- 66dc6f8: kit-auth: `@tropicalhub/kit-auth/oauth`, an OAuth 2.1 authorization server for the assistants that connect to an application (an MCP server above all). `defineOAuthServer` serves the discovery documents (RFC 8414 and RFC 9728), client registration by Client ID Metadata Document (with protection against requests to the internal network) or by dynamic registration, `/oauth/authorize` with a signed consent request that the application renders and answers with `decide`, and the token, registration and revocation endpoints. PKCE S256 only, single-use codes, refresh tokens that rotate (a spent one presented again ends the whole grant), tokens stored as hashes and bound to one resource (RFC 8707), strict redirect addresses, RFC 6749 JSON errors and per-network limits. `verifyAccessToken`, `listGrants`, `revokeGrant` and `revokeAllOf` let the application check tokens and show and end grants; `subjectStillActive` is asked at every verification so a person who leaves loses their tokens at once. Memory and Postgres stores (`/oauth/postgres`, tables in `sql/auth.sql`) and a conformance suite (`/oauth/testing`).

  kit-mcp: the 401 can point to the protected resource metadata (`resourceMetadataUrl` and `challengeScope` options, `WWW-Authenticate: Bearer resource_metadata="..."`, `error="invalid_token"` when a token was sent), and `resourceMetadataUrl` and `protectedResourceMetadata` build the address and the RFC 9728 document.

  kit-auth: `isAllowedOrigin` and every state-changing route now also read Fetch Metadata, as the OWASP CSRF cheat sheet recommends: when `Sec-Fetch-Site` is `cross-site` or `none` the request is refused with `origin_not_allowed`; `same-site` and `same-origin` go on to the exact `Origin` list, which keeps sibling hosts apart and lets an API on another origin of the same site work. Without the header the `Origin` check is exactly as before. The OAuth endpoints take no cookie and do not go through it.

  kit-auth OAuth server hardening: the document of a client is fetched through one lookup whose answer is the address the socket connects to (no DNS rebinding), every address must be public (IPv6 by allowlist, IPv4 written inside IPv6 decoded), document reads have their own rate limit and a cap in flight, and the app is always told the same thing when it cannot be verified. `purgeOAuth(store)` for a job; registered apps nobody allowed are purged after a week and are the only ones the cap counts. `impliedScopes`, a consent request answered once, bodies bounded before they are read, an `onGrant` that fails closed, `invalid_client` as `400` unless credentials were sent, `frame-ancestors 'none'` on `/oauth/authorize`, and `rateLimiter` for limits shared by several processes.

  kit-auth OAuth server, second round: `allowClientIds` (exact `client_id` URLs) beside `allowHosts`; a client document host that is down answers `temporarily_unavailable`, not `invalid_client`; registered apps keep the network that registered them, one network holds at most `maxUnusedAppsPerNetwork` (20) that nobody allowed and a full table evicts the oldest unused one that is at least an hour old, so registration cannot lock others out; `createGrant` refuses (`invalid_client`) when the app was purged meanwhile; consent ticket and sign-in return path are bounded; an injectable limiter that rejects or answers a non-number refuses and is reported; a grant that `onGrant` could not record is revoked with reason `not_recorded` (`onRevoke` is told) and a failing revoke is reported loudly. Store interface: `OAuthClientRecord.network`, `countUnusedRegisteredClients(network?)`, `evictUnusedRegisteredClients(olderThan, count, network?)`, `createGrant` returns a boolean; `sql/auth.sql` adds `kit_auth_oauth_clients.network` (idempotent).

## 0.2.0

### Minor Changes

- 51c915f: Three additions an application needed to move onto the kit. `signOutSession(sessionId)` ends one session by the id `authenticate` answered, for a handler that no longer holds the token. `limits.codesPerHourPerNetwork` gives one network a share of the hourly code mail of an address, so that a single sender cannot use the whole hour up; it defaults to `codesPerHour`, which changes nothing. `defineAuth` and `createAuthRoutes` now keep the type of the account the application's directory answers, so `session.account` carries its own fields without a second lookup.
- 3b0f517: `@tropicalhub/kit-auth/invitations`: the part of an invitation that is the same in every application. `defineInvitations({ store })` issues a 256-bit token kept only as a hash, finds the invitation a token opens (unknown, spent, retired and expired answer the same), spends it for exactly one caller even when several come together, retires what a new invitation replaces and purges old ones. Memory store, Postgres store (`/invitations/postgres`, table `kit_auth_invitations` in `sql/auth.sql`) and `runInvitationConformance` (`/invitations/testing`) for a store of your own. Who may invite, the account's role and the mail stay in the application.
- 57f9813: `@tropicalhub/kit-auth/saml`: single sign-on by SAML 2.0 with one identity provider (Microsoft Entra ID, Google Workspace, Okta, ADFS). `defineSaml` takes the provider's metadata file, and `createSamlRoutes` mounts the start, the ACS and the metadata on `Bun.serve`. An answer counts only when the declared provider signed it, for this audience and address, in time, for an e-mail of `emailDomains`, and as the first reply to an open request of the same browser. Finding or creating the account stays in the application. Memory store, Postgres store (`/saml/postgres`, table `kit_auth_saml_requests` in `sql/auth.sql`), and a fake provider and `runSamlStoreConformance` in `/saml/testing`. It needs two optional peers, `@node-saml/node-saml` and `@xmldom/xmldom`; the rest of the package still has no dependency.

## 0.1.1

### Patch Changes

- dccf712: Timings measured again after the security fixes, on the same machine. A code request got slower: p50 from 3.4 ms to 5.1 ms, p99 from 4.4 ms to 6.5 ms, and from 290 to 194 per second one at a time, mostly because it now commits three transactions instead of two (the new one counts the hourly mail ceiling). `authenticate` did not change beyond run-to-run noise (p50 103 µs on Postgres, 1.2 µs on the memory store). Documentation only, no code change.

## 0.1.0

### Minor Changes

- 379d852: New `@tropicalhub/kit-auth`: declarative login and sessions for Bun. E-mailed one-time codes bound to the asking browser, argon2id passwords with reset by code, revocable sessions with sliding and absolute expiry, "sign out everywhere" through an account epoch, request limits per address and network, with a daily budget of failed guesses, where a browser that signed in before cannot be crowded out by strangers, `Bun.serve` routes with `__Host-` cookies and Origin check, a framework-free browser client, React hooks, memory and Postgres stores and `runAuthConformance`. A first password needs a reset code. `verifyPassword`, `openSession` and `signInRoutes: false` let an application keep a second factor of its own.

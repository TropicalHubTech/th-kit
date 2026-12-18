# @tropicalhub/kit-auth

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

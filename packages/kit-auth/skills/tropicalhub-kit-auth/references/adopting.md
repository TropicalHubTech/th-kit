# Moving an existing login to kit-auth

## Data

- **Accounts.** Keep your table. Map `active` from whatever blocks a sign-in today (disabled, deleted, invitation not accepted) and add `epoch integer not null default 0`.
- **E-mail.** The kit compares addresses in one form (`normalizeEmail`: trimmed, Unicode NFC, lower case). Normalize the stored ones first and make the column unique.
- **Password hashes.** The default hasher is `Bun.password`, which reads argon2 and bcrypt hashes; check a sample of yours before switching. Peppered or custom formats need `methods.password.hasher`. Markers for "no password yet" must read as `null`.
- **Sessions and codes.** The kit imports neither. A session table whose token hash is the hex SHA-256 of `token:` followed by the token (32 random bytes as base64url) may be copied into `kit_auth_sessions`, live rows of active accounts only, with the account's `epoch`, in one migration step that also drops the old table, so that a later boot cannot bring an ended session back. Anything else signs in once again. Pending codes are lost either way. Drop the old tables after the switch.
- **Your own limits.** Match them with `limits` before the switch, `ipv6NetworkPrefix` included: the default counts a `/64` as one network, so a login that counted a `/48` must say so.

The placeholder checked for an unknown address is made by the declared hasher. If your stored hashes use a cost other than the default, declare `methods.password.hasher` with that cost, so both take the same time.

## Behavior to check

- Old clients that send a bearer token: the routes speak cookies. A native app keeps cookies and sends an `Origin` listed in `origins`.
- Lockout of an account after wrong passwords is replaced by request limits. An account is never locked: a browser that signed in before keeps its own room. A browser that never did can be refused for as long as a wide crowd of networks keeps asking for that address, so keep alerting on `rate_limited`.
- "Forgot password" by link becomes a code typed on the same browser that asked.
- Registration stays yours. Invitations: `defineInvitations` from `/invitations` keeps the hashed token, its life and its single use; a table of your own with a token hash, an expiry and an accepted-at moves into `kit_auth_invitations` the same way as sessions do (same hash, pending rows only, one migration step that also drops the old table). After you verify the person your way, call `openSession(account)` in your own route, or send them to sign in with a code.
- Single sign-on by SAML: `/saml` replaces a hand-written ACS. Keep the registered entity ID and ACS address, so that nothing changes at the provider.
- A second factor stays yours: `verifyPassword`, your step, `openSession`, with `signInRoutes: false` so that no route of the kit skips it.
- A first password set by a signed-in person with no code is gone: send them a reset code (`setPassword` answers `code_required`).
- Code that redeems without the routes passes the client's `ip` to `verifyCode` and `resetPassword`.

## Behind a proxy

| Deployment                                                           | `trustedProxyHops` |
| -------------------------------------------------------------------- | ------------------ |
| Bun reached directly                                                 | 0                  |
| One reverse proxy or load balancer that appends to `x-forwarded-for` | 1                  |
| CDN in front of a load balancer                                      | 2                  |

Bun must not be reachable around the proxies you declare.

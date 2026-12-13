---
"@tropicalhub/kit-auth": minor
---

Three additions an application needed to move onto the kit. `signOutSession(sessionId)` ends one session by the id `authenticate` answered, for a handler that no longer holds the token. `limits.codesPerHourPerNetwork` gives one network a share of the hourly code mail of an address, so that a single sender cannot use the whole hour up; it defaults to `codesPerHour`, which changes nothing. `defineAuth` and `createAuthRoutes` now keep the type of the account the application's directory answers, so `session.account` carries its own fields without a second lookup.

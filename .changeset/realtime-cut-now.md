---
"@tropicalhub/kit-realtime": minor
---

A connection no longer keeps hearing after the person loses access, until the next session check. `hub.disconnect({ userId })` or `hub.disconnect({ sessionId })` closes those sockets on the spot with `CloseCode.SessionEnded` (and a handshake that was being authenticated is closed as it opens), and `hub.revalidate({ userId })` asks `canSubscribe` again of their live subscriptions: the ones no longer allowed are dropped and answered `forbidden`, the others are left as they were, with no event missed. Call them after the commit that took the access away; they act on one instance only, so with several the call must reach all of them (`accessChanged` already does through the outbox). `revalidate` takes `{ isAdmin }` as a second argument for a change of the administrator flag.

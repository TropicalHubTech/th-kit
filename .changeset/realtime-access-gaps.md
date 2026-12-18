---
"@tropicalhub/kit-realtime": minor
---

Access that changes is applied at once: `accessChanged([personId])`, written to the outbox in the transaction of the change, closes the connections of those people (`CloseCode.AccessChanged`) so that the session, the administrator flag and every channel are authorized again. Fixed: handshakes that arrive together no longer slip past `maxConnections` and `maxConnectionsPerIp`; a channel name is normalised when it is built, so a UUID in capitals no longer listens to a channel nobody writes to, and the hub refuses such a name (`forbidden`) instead of accepting a subscription that never hears; leaving a channel and asking for it again is no longer undone by a late failure of the first request. `limits.maxSubscriptionsPerConnection` (default 16, as before) replaces the fixed cap, and the default burst follows it.

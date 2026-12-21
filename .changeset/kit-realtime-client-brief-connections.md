---
"@tropicalhub/kit-realtime-client": patch
---

Fixed: the reconnect wait started over on every `hello`, so a server that accepts the connection and drops it right away (rate limit, a crash after the handshake) was asked again about twice per second by every client, and `poll` never ran. Connections that die before a heartbeat now count as failed attempts from the second one in a row: the wait grows and polling starts.

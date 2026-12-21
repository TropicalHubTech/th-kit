---
"@tropicalhub/kit-audit": patch
---

On the server, the timer that sends a batch ran inside the request that had set it, so with `captureOutgoingFetch` on, a destination that delivers through `fetch` was recorded as a call of that request; that line made another batch, which was recorded too, without end. The transport now runs outside the request: only the calls of the application enter the record. Nothing to change in the application.

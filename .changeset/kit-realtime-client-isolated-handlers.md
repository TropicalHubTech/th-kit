---
"@tropicalhub/kit-realtime-client": patch
---

Fixed: an exception in one screen's `onEvent`, `onResync` or `onForbidden` kept the event from the other subscribers of the channel (it was already marked as seen, so it was lost for them), and one in an `onStatus` listener could stop the client from ever reconnecting. Each handler now runs on its own; what it throws still surfaces as an uncaught error.

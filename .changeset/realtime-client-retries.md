---
"@tropicalhub/kit-realtime-client": minor
---

Fixed: a channel the server could not open at that moment (`unavailable`, `too_many_subscriptions`) stayed silent until the next reconnect, and is now asked for again with backoff; leaving a screen before the server answered left the subscription open there, holding one of its places. When access changes (4403) the client comes back at once and asks again for what had been refused, so `onForbidden` may run again on a channel that is still refused.

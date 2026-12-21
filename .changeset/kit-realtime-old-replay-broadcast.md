---
"@tropicalhub/kit-realtime": patch
---

Fixed: when a client resumed after more than two minutes away (or right after the hub restarted), the old events replayed to it were also published to every other subscriber of the channel. A screen that had just read its state received past events as if they were new. Old rows now go only to the client that missed them.

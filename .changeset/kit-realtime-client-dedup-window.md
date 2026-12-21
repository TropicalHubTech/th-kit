---
"@tropicalhub/kit-realtime-client": patch
---

Fixed: the client remembered the last 128 event ids of a channel, while the hub may send up to 200 late rows again on every resume. Past 128, every repeated event reached `onEvent` a second time, after newer ones. It now remembers 1,024.

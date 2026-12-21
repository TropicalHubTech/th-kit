---
"@tropicalhub/kit-realtime": patch
---

Fixed: `readTimeoutMs` did not cover the reads of a subscription. When the database hung on one, the client kept an open socket (so it did not poll) on a channel that never went live. It now gets `unavailable` after the timeout, and kit-realtime-client asks again.

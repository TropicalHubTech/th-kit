---
"@tropicalhub/kit-realtime-client": patch
---

Fixed: when a `poll` was still in flight while the socket came back and dropped again, two polling loops ran for the same subscriber, doubling the requests, and one of them could not be cancelled. Each subscriber now has at most one.

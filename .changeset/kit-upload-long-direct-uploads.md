---
"@tropicalhub/kit-upload": patch
---

Fixed: the bytes of a direct upload go straight to the storage, so nothing renewed its `expiresInMs` (24 hours by default): one that took longer, or was paused and continued the next day, was removed by `sweep` with parts already sent and started again from zero. Asking for the addresses of the next parts now renews it, with at most one write per half of that time.

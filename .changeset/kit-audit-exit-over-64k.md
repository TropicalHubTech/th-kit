---
"@tropicalhub/kit-audit": patch
---

Leaving a screen with more than 64 KiB waiting no longer loses the rest: what the browser refuses to take on the way out is sent again as a normal request while the page is still open. When the page itself closes, the 64 KiB of the browser still apply.

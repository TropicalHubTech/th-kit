---
"@tropicalhub/kit-audit": patch
---

A forced `finalize` (page closing, `stop()`, a server session released) sent one batch of up to 120 events and threw the rest of the buffer away without a line that said so; after a while offline up to 400 events wait there. All of them now leave, in as many batches as needed: at once where there is a beacon, one after the other where there is not, since the destination drops an order number lower than the last it has. A browser still accepts about 64 KiB on the way out. Nothing to change in the application.

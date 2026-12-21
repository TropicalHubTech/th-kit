---
"@tropicalhub/kit-drafts": patch
---

Fixed: `outbox.discard`, a second send of the same draft and `leave` had no effect on a queue that was already going: the entry given up was sent all the same, the replaced one went together with the new one, and the rest of a send with several requests went on (and was written back into the browser). They now stop at the request on its way, and its `taken` is no longer reported.

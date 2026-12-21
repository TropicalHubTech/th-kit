---
"@tropicalhub/kit-drafts": minor
---

Fixed: one draft that the route refuses for what it is (over `maxBytes`, malformed) stopped every other draft after it from ever reaching the account, and was sent again whole on each round of typing. The others now go on, and the refused one is only told again after it changes. New export `DraftRefusedError`: throw it from the `put` of a `DraftAccount` of your own to say the same; any other error still means "not now".

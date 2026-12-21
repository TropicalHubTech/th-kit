---
"@tropicalhub/kit-drafts": patch
---

Fixed: when the account failed for a moment (503) after the last key was typed, the draft stayed only on that device until the person typed again or the page was shown again. The retry that already sends the queue every 15 s now also tells the account of the drafts it misses; with none missing it makes no request.

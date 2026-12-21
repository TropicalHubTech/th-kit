---
"@tropicalhub/kit-drafts": patch
---

Fixed: opening a form asks the account for its drafts at once, and when it answered before IndexedDB did, its older copy replaced the newer draft typed without connection, in the page and in the browser. `pull` now waits for the drafts of the browser to be read.

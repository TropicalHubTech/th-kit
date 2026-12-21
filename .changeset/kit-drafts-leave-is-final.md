---
"@tropicalhub/kit-drafts": patch
---

Fixed: `leave()` posted to the other tabs after closing the channel, so with `BroadcastChannel` it always rejected (a sign out that awaits it failed) and the other tabs were not told. And an answer of the account that arrived after leaving wrote the drafts of the person back into the browser.

---
"@tropicalhub/kit-drafts": patch
---

Fixed: when the browser refused to store an entry of the queue (quota, private window), the next `flush` read the storage, did not find the entry and dropped it without sending, while the person had been told that it was waiting. And an entry that could not be removed or updated after the server took it was sent again on every retry. The page now remembers both by itself.

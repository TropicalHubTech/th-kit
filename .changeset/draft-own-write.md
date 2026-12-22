---
"@tropicalhub/kit-drafts": patch
---

Fixed: the first change typed in an untouched form came back to it as a draft from elsewhere: `arrive` was called with what had just been typed and `recoveredAt` said that a text had been recovered. The store tells of a write before the form knows its version; the form now ignores the notice of its own write.

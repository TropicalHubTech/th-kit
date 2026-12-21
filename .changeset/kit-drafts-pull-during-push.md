---
"@tropicalhub/kit-drafts": patch
---

Fixed: `pull` trusted a list that the server answered before a write of this browser arrived. When the connection came back (`push` and `pull` run together) a draft just saved could vanish from the screen, and a draft just sent could come back and be sent again. The list now only takes away drafts the account already had when it was asked, and never brings back one removed while it was on its way.

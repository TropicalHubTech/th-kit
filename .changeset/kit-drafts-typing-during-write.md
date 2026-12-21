---
"@tropicalhub/kit-drafts": patch
---

Fixed: when the person typed again while the browser was still storing the previous version, the end of that write put the previous version back in the store, and the last characters typed were lost from the browser and never reached the account.

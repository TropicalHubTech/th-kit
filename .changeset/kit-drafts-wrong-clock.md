---
"@tropicalhub/kit-drafts": patch
---

A browser with a wrong clock no longer loses drafts. With the clock behind, what was typed over a draft from another browser was taken as older and replaced by it; now it always counts as newer than what it was typed over. With the clock ahead, what others wrote was ignored until the real time caught up. `KeptDraft` gains the optional `accountSavedAt`; nothing to migrate.

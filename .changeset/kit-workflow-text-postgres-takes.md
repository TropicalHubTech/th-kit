---
"@tropicalhub/kit-workflow": patch
---

Fixed: a NUL character, or an emoji cut in half, anywhere in a payload made Postgres refuse the whole write. When it was in the answer of an action, the action had happened and the log never said so. Both are now stored as the replacement character (U+FFFD), in the event log and in the transcript, and `append` returns exactly what was stored.

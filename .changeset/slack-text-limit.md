---
"@tropicalhub/kit-slack": patch
---

The write tools tell the model the real limit of a message (4,000 characters, it said 39,000), so a longer text is refused as too long instead of with a message about an invalid id.

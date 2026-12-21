---
"@tropicalhub/kit-realtime": patch
---

Fixed: with `sweepWindowSeconds` above 120, the hub forgot which rows it had delivered while the sweep was still reading them, so every event went out again two minutes later and an `accessChanged` closed the same connections again. The memory of delivered ids now always outlasts the window.

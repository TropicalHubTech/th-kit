---
"@tropicalhub/kit-upload": patch
---

Fixed: an `input` with a NUL character, or an emoji cut in half, was refused by Postgres and answered `unavailable`, so the browser kept trying again. It is now answered `invalid_input`.

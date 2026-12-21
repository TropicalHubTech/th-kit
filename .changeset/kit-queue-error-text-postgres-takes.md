---
"@tropicalhub/kit-queue": patch
---

Fixed: an error message with a NUL character (text that came from a file or another system) could not be written to `last_error`, so the job stayed running until its lease expired and then ran again or died as `lease_expired`. `safeErrorMessage` now replaces control characters and repairs an emoji cut in half.

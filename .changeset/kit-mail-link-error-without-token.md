---
"@tropicalhub/kit-mail": patch
---

Fixed: the error for a mail link that is not absolute repeated the first 60 characters of the link. With the public address of the app missing (`undefined/reset/<token>`) a reset or login token ended up in `last_error` and in the logs, although the job's payload is wiped to keep it out. The message now shows only how the link starts.

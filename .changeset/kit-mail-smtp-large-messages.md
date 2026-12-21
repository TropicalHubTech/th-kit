---
"@tropicalhub/kit-mail": patch
---

Fixed: `createDevProvider({ smtp })` handed a message to the socket once and ignored how much of it was taken, so a mail with an attachment of a few megabytes was cut and the send waited for an answer that never came, until the job timed out. The rest is now sent as the socket drains.

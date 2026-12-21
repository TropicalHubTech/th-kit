---
"@tropicalhub/kit-drafts": patch
---

Fixed: when the queue went all together and the server answered 429, `httpSend` took it for a refusal of what the person wrote: the send left the queue and the form showed an error. It now waits and goes on the next retry, as with 401, 408 and 5xx.

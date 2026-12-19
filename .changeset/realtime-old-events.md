---
"@tropicalhub/kit-realtime": patch
---

Fixed: after a time with nobody connected, the events of the last seconds are no longer published as news to whoever arrives first, after the state it has just read, and an access change made before the person signed in no longer closes their connection. Who resumes still receives what committed late, before the rest.

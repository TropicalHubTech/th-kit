---
"@tropicalhub/kit-audit": patch
---

`captureOutgoingFetch` read the method only from the second argument, so `fetch(new Request(url, { method: "DELETE" }))` counted as a read: a write that worked never entered the record, and one that failed was written as `GET`. The method of the `Request` is now used, as `fetch` itself does. Nothing to change in the application.

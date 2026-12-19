---
"@tropicalhub/kit-realtime": patch
---

Fixed: after a time with nobody connected, the events of the last seconds are no longer published as news to whoever arrives first, and an access change made before the person signed in no longer closes their connection. A row that commits after others with a higher id now reaches who was away at that moment and resumes. More than 1000 rows in the sweep window are all read (`readRecent` takes the last id of the page before; an outbox without it keeps working with one page). When the outbox does not answer the first handshakes within `catchUpMs` (5 s) they get a 503 and try again, reported as `realtime_catch_up_failed`.

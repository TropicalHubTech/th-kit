---
"@tropicalhub/kit-slack": minor
---

New package: Slack for server code that listens and answers for people. One connection per person and workspace (OAuth v2 with user scopes, token rotation), declared listening over Socket Mode with an audience on every message (a message nobody is known to be allowed to see is delivered to nobody), backfill that says when it was cut, context reads, sends that never repeat an unconfirmed write (`unknown_outcome`), request signature verification, an app manifest, AI tools (`./tools`), an in-memory fake Slack and a conformance suite (`./testing`).

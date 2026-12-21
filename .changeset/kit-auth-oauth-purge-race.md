---
"@tropicalhub/kit-auth": patch
---

On Postgres, the purge and the eviction of unused OAuth apps no longer remove an app that a person is allowing at that moment. Before, the new grant could be left without its app, which was then refused with `invalid_client` at its next token refresh. No table changes.

---
"@tropicalhub/kit-ai": patch
---

On Postgres, the per-scope ceiling now holds when two assistants spend on the same scope at the same moment. Before, each one locked only its own feature, so both could take the last room of the scope and pass its ceiling. No table changes: a reservation with a scope takes one more advisory lock.

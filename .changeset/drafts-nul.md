---
"@tropicalhub/kit-drafts": patch
---

Fixed: a draft with a NUL or half of an emoji was refused by Postgres on every try, and the drafts after it in the same browser never reached the account. The refused character is now stored as the replacement character. `runDraftRepositoryConformance` has a new test for it: a repository of your own over `jsonb` may need the same care.

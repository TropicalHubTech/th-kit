---
"@tropicalhub/kit-auth": patch
---

An OAuth authorization code presented twice at the same moment now gives tokens to nobody. Before, a second presentation that arrived while the first was still writing its grant was refused, but the grant of the first one stood. No table changes: the Postgres store marks such a code in the `grant_id` column it already has. `runOAuthStoreConformance` checks the rule, so a store of your own must refuse `createGrant` for a code that `takeCode` already reported as reused.

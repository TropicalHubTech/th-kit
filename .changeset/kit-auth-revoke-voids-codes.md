---
"@tropicalhub/kit-auth": patch
---

`oauth.revokeAllOf` also voids the authorization codes the person's apps were given and had not exchanged, and ends a grant being written at that very moment. Before, an app could still connect for up to a minute after the person was revoked. **For a store of your own:** `revokeGrantsOf` must do the same; `runOAuthStoreConformance` has two new rules for it. No table changes.

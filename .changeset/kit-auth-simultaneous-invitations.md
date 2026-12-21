---
"@tropicalhub/kit-auth": patch
---

Invitations issued for one account at the same moment now leave exactly one that opens; before, all of them did. The stores of the kit do it in the new optional `InvitationStore.replaceFor`, one transaction with a lock per account. A store of your own keeps working without it, as before, and gains the guarantee by adding it; no table changes.

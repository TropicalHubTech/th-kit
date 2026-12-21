---
"@tropicalhub/kit-mail": patch
---

Fixed: `createMailer` compared a recipient written as `Name <address>` with the name included, so an opt-out mail went to an address on the suppression list, an anonymised `.invalid` address was not dropped, the same address with and without a name got two copies, and the unsubscribe link was built for the whole text. Every rule now looks at the address inside the brackets; the name is kept in the mail. The unsubscribe link and the suppression list always receive the bare address.

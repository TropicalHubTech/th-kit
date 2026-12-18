---
"@tropicalhub/kit-auth": minor
---

`@tropicalhub/kit-auth/invitations`: the part of an invitation that is the same in every application. `defineInvitations({ store })` issues a 256-bit token kept only as a hash, finds the invitation a token opens (unknown, spent, retired and expired answer the same), spends it for exactly one caller even when several come together, retires what a new invitation replaces and purges old ones. Memory store, Postgres store (`/invitations/postgres`, table `kit_auth_invitations` in `sql/auth.sql`) and `runInvitationConformance` (`/invitations/testing`) for a store of your own. Who may invite, the account's role and the mail stay in the application.

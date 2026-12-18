# @tropicalhub/kit-access

## 0.1.0

### Minor Changes

- cafdef0: New package: roles and permissions. `defineAccess` declares the permissions in code and decides (`can`, `canSomewhere`, `reach`) the same way on the server and in the browser (`/policy`). `createAccess` keeps roles that people edit, gives them everywhere or inside one scope, refuses giving, taking or editing what the actor does not hold, always leaves one active owner, suspends, restores and forgets people, writes the history and joins the caller's transaction. Memory store, Postgres store (`/postgres`, tables in `sql/access.sql`) and `runAccessConformance` in `/testing`.

# @tropicalhub/kit-access

## 0.2.1

### Patch Changes

- f889360: The documentation now teaches `bunx @tropicalhub/skills install`, which also works in a project that has not installed `@tropicalhub/skills` yet.

## 0.2.0

### Minor Changes

- 90838df: `subjectIds: "uuid"` refuses a person's id written in any other way than the database writes it: ids are compared as text, so an id in capitals was taken for somebody else and the rules about the real person were not applied. `updateRole` also takes `add` and `remove`, applied to what the role has at that moment, so two people who edit it at once keep both changes. The id of a deleted role is never used again (`role_exists`). A store of your own should add `wasRoleDeleted` to its writer: without it everything works as before, and the conformance suite says it is missing. `sql/access.sql` gained one small index for that check; run it again when it suits you.

## 0.1.0

### Minor Changes

- cafdef0: New package: roles and permissions. `defineAccess` declares the permissions in code and decides (`can`, `canSomewhere`, `reach`) the same way on the server and in the browser (`/policy`). `createAccess` keeps roles that people edit, gives them everywhere or inside one scope, refuses giving, taking or editing what the actor does not hold, always leaves one active owner, suspends, restores and forgets people, writes the history and joins the caller's transaction. Memory store, Postgres store (`/postgres`, tables in `sql/access.sql`) and `runAccessConformance` in `/testing`.

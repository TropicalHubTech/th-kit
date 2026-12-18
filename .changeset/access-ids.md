---
"@tropicalhub/kit-access": minor
---

`subjectIds: "uuid"` refuses a person's id written in any other way than the database writes it: ids are compared as text, so an id in capitals was taken for somebody else and the rules about the real person were not applied. `updateRole` also takes `add` and `remove`, applied to what the role has at that moment, so two people who edit it at once keep both changes. The id of a deleted role is never used again (`role_exists`). A store of your own should add `wasRoleDeleted` to its writer: without it everything works as before, and the conformance suite says it is missing. `sql/access.sql` gained one small index for that check; run it again when it suits you.

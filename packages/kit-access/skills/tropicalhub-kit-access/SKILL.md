---
name: tropicalhub-kit-access
description: Guides correct use of @tropicalhub/kit-access, roles and permissions for Bun (defineAccess from /policy, createAccess, createPostgresAccessStore from /postgres, createMemoryAccessStore, runAccessConformance from /testing). Use when the user asks for roles, permissions, RBAC, authorization, access control, who can see or edit something, roles editable on a screen, access limited to a client, project or team, the last administrator, privilege escalation, an audit of access changes, or when code imports @tropicalhub/kit-access. Also use to move hand-written role checks to the kit.
---

# @tropicalhub/kit-access

Permissions are declared in code with `defineAccess`; roles are data; a role is given everywhere or inside one scope. People, screen text and who sees what stay in the application.

## Steps

1. In the shared contract package, `defineAccess({ scopes, permissions })` from `/policy`. Name a permission for the thing and the action (`margins.read`). Split what different people may see: salary, cost and price are three permissions, not one.
2. Apply `sql/access.sql`, then `createAccess(policy, { store: createPostgresAccessStore(sql), manageRoles, manageMembers })`.
3. Seed the first owner: `assign({ subjectId, roleId: OWNER_ROLE_ID }, { by: SYSTEM })`.
4. In the route guard, `access.of(accountId)` once per request; each handler asks `can(permission, within)`.
5. Send `grants` to the browser and rebuild with `policy.access(grants)`.
6. On every change, write an event for each `affected` person in the same transaction, so their screen adapts. With kit-realtime, also write `accessChanged(ids)`, which authorizes their open subscriptions again.

## Right patterns

- `within` carries every level of the thing, read from the database: `{ client: project.clientId, project: project.id }`.
- Filter a list with `reach`, in the query. Filtering after reading leaks counts and pages.
- Drop a restricted field from the answer; do not send `null` with a flag, and never rely on the screen hiding it.
- Restricted data gets its own realtime channel, authorized with `can`.
- Turn `AccessError.code` into screen text in one place.
- Changes inside your transaction: `sql.begin("ISOLATION LEVEL READ COMMITTED", ...)`.

## Pitfalls

- `can(permission)` without `within` is false for somebody who holds it only in one scope. That is on purpose: pass where.
- `canSomewhere` is for menus. Allowing an action with it opens every scope.
- A role limited to a scope silently gives nothing for permissions not declared for that kind: show it with `policy.effective`.
- `SYSTEM` skips every check. Never reach for it because a request was refused.
- Suspend people with `suspend` and delete them with `forget`, not only in your own table, or they still count as the last owner.
- Inside `sql.begin`, pass `transaction` to every call, and call the kit before touching your own rows.
- Ids are compared as text: pass the id read from your database, never the one in the URL, and set `subjectIds: "uuid"` when they are UUIDs.
- The id of a deleted role is never accepted again.
- Which role sees what is a business decision: ask, do not invent it.

## Moving hand-written checks

List every `role === "..."` and give each one the permission it stands for. Keep the old roles as rows with those permissions, switch the guard, then delete the role column.

Full reference: `node_modules/@tropicalhub/kit-access/llms-full.txt`.

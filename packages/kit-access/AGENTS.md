# @tropicalhub/kit-access

Roles and permissions: permissions are declared in code, roles are data that people edit on a screen, and a role is given everywhere or only inside one scope (a client, a project, a team). The kit owns the decision, the rules of who may change what, the history and the stores. People, the list of permissions, screen text and the rule of who sees what stay in the application. No dependency.

## Declare

In the package your server and your screens share:

```ts
import { defineAccess } from "@tropicalhub/kit-access/policy";

export const policy = defineAccess({
  scopes: ["client", "project"],
  permissions: {
    "tasks.edit": { scopes: ["client", "project"] },
    "margins.read": { scopes: ["client"] },
    "salaries.read": {}, // no scopes: counts only when held everywhere
    "roles.manage": {},
    "members.manage": { scopes: ["client", "project"] },
  },
});
```

On the server:

```ts
import { createAccess } from "@tropicalhub/kit-access";
import { createPostgresAccessStore } from "@tropicalhub/kit-access/postgres";

const access = createAccess(policy, {
  store: createPostgresAccessStore(sql), // apply sql/access.sql first
  manageRoles: "roles.manage",
  manageMembers: "members.manage",
  subjectIds: "uuid", // when the ids of your people are UUIDs
});
```

A wrong declaration throws `AccessDeclarationError` at boot, and the message says what to change. A misspelled permission does not compile.

## Decide

- `const can = await access.of(personId)` once per request (one query), then:
  - `can.can("tasks.edit", { client: task.clientId, project: task.projectId })`. Pass every level the thing sits in, read from your database, never from the request. One matching level is enough.
  - `can.reach("margins.read", "client")` for a list: `{ everywhere: true }` or the ids to filter by. If the list can be limited by several kinds, ask for each and join them with `OR`.
  - `can.canSomewhere(...)` only to show or hide a menu entry.
- Without the second argument, `can` is true only for a permission held everywhere. Forgetting it refuses; it never opens.
- Ask for a permission, never for a role.
- Leave a field out of the answer when the person may not see it. Hiding it on the screen is not protection. The same goes for realtime events and tools: give restricted data a channel of its own, authorized with `can`.
- To the browser, send `can.grants`; there, `policy.access(grants)` decides the same way, to hide what would be refused.

## Change

`createRole`, `updateRole`, `deleteRole`, `assign`, `unassign`, `suspend`, `restore` and `forget` take `{ by, transaction }`. They answer `affected` (person and new version) when somebody's access may have changed. A refusal throws `AccessError` with a stable `code` and writes nothing.

```ts
await sql.begin("ISOLATION LEVEL READ COMMITTED", async (transaction) => {
  const { affected } = await access.assign(
    { subjectId: personId, roleId, scope: { kind: "client", id: clientId } },
    { by: session.accountId, transaction },
  );
  for (const { subjectId, version } of affected) await announce(transaction, subjectId, version);
});
```

- `by` comes from the session. `SYSTEM` is for seeds and migrations: it skips every check.
- `updateRole` takes the whole list (`permissions`), or only what changes (`add`, `remove`). With one switch per permission on the screen, send `add` and `remove`: with the whole list, two people editing the same role undo each other.
- Disable and enable people with `suspend` and `restore`, in the transaction of your own change. The roles are kept.
- Call the kit before touching your own rows in that transaction. Two transactions that lock in opposite orders end in a deadlock.
- One change at a time inside a transaction: `await` each one before starting the next, and before opening or rolling back a savepoint. A savepoint rolled back under a running change undoes part of it in silence.
- Inside your transaction, always pass it. Without it the change waits for the lock your own transaction holds, and fails after 10 seconds (`lockTimeoutMs`).
- An invited person who has not arrived yet: `suspend` first, then `assign`, so that they never count as the last owner. When they accept, `restore` by `SYSTEM`: they hold nothing yet to ask with.
- Deleting a person for good: `forget`, or they go on counting as an owner.
- Check that `subjectId` is a person of yours. The kit cannot tell, and an owner who does not exist counts as one.
- Ids are compared as text. Pass the id that your database returned, never the one in the URL: a `uuid` column also finds a person by an id in capitals, and here that would be somebody else, with rules of their own. `subjectIds: "uuid"` refuses any other spelling with a `TypeError`; places (`scope.id`) need the same care.
- The id of a deleted role is never used again (`role_exists`), so a seed that creates its roles at every boot does not bring back what somebody deleted. It is read from `kit_access_log`: do not prune the `role.deleted` lines.
- The first owner: `access.assign({ subjectId, roleId: OWNER_ROLE_ID }, { by: SYSTEM })`.
- At boot, log `await access.undeclared()`: permissions a role still lists and the code no longer has. They do nothing and are kept, in case the release is rolled back; `dropUndeclared` removes them.

## Rules the kit enforces

- **No way up.** Giving or taking a role needs `manageMembers` in that place and every permission the role lists, held there. A permission that does nothing in that place is asked for too, because a later release may make it count: keep permissions that are limited and permissions that are not in separate roles. Editing a role needs `manageRoles` and every permission added or removed. Suspending, restoring or forgetting somebody needs `manageMembers` everywhere and all that they hold.
- **The owner.** One built-in role (`owner`) holds every permission, including the ones you declare later. Only an owner gives it, takes it, or suspends who holds it, and only an owner gives a role that lists undeclared permissions (taking it away stays open to who manages people). It cannot be edited or limited to a scope, and one active owner always remains, even when two leave at once.
- **Changes are serialized** and decided on what is committed: whoever lost the right a moment ago is refused. A caller's transaction must be READ COMMITTED; another level is refused.
- **Limited roles.** A role limited to a scope gives only the permissions declared for that kind; the rest does nothing there. `policy.effective(permissions, scope)` tells which ones, for the screen.
- **History.** Every change leaves a line with ids and permission names. No person's name or address is stored.

## Roles fixed in the code

When roles never change, no store is needed: `policy.access(roles.map((role) => ({ permissions: ROLES[role], scope: null })))`.

## Limits

- `of` reads on every call. An open realtime subscription was authorized when it was made. With kit-realtime, write `accessChanged(affected.map((one) => one.subjectId))` to the outbox in the same transaction: those people are authorized again on every channel at once.
- Changes wait for one another in one line for the whole database. They are rare; do not call them in a loop inside a request.
- There is no "deny" and no hierarchy of scopes or roles: what a person may do is the sum of what they were given.

## Test

Use `createMemoryAccessStore()` in tests. A store of your own runs `runAccessConformance("mine", async () => ({ store }))` from `/testing`.

<!-- exports:start (generated by `bun run docs:agents`, do not edit) -->

### `@tropicalhub/kit-access`

- `interface Access<Permission extends string`: What one person may do.
- `type AccessAction`
- `class AccessDeclarationError extends Error`: A declaration is wrong.
- `class AccessError extends Error`: A change was refused and nothing was written.
- `type AccessErrorCode`
- `interface AccessLogEntry`: One line of the history.
- `interface AccessManager<Permission extends string, Kind extends string, Transaction>`
- `interface AccessOptions<Permission extends string, Transaction>`
- `interface AccessReader`
- `interface AccessStore<Transaction`: `memory` and `postgres` implement it; `runAccessConformance` proves one of your own.
- `interface AccessWriter extends AccessReader`
- `type Actor`
- `interface Affected`: A person whose access may have changed: tell their screen, in the same transaction.
- `interface Assignment`
- `interface AssignmentFilter`
- `interface ChangeOptions<Transaction>`
- `function createAccess<Permission extends string, Kind extends string, Transaction`: Roles and their holders, over a policy and a store.
- `function createMemoryAccessStore(): AccessStore`: For tests and local development.
- `function defineAccess<`: Declares every permission of the application.
- `interface Grant`: Permissions a person holds, everywhere (`scope: null`) or inside one scope.
- `const OWNER_ROLE_ID`: The role that holds every permission.
- `interface PermissionDeclaration<Kind extends string`
- `type PermissionOf<P>`
- `interface Policy<Permission extends string`
- `type Reach`: What a list may show: everything, or only what sits in these ids.
- `type RoleChanges<Permission extends string>`: `permissions` is the whole list, for a form that saves everything together.
- `interface RoleRecord`
- `interface RoleView<Permission extends string`
- `interface Scope<Kind extends string`: One place a role may be limited to: `{ kind: "project", id: "42" }`.
- `type ScopeKindOf<P>`
- `interface SubjectRecord`
- `const SYSTEM: unique symbol`: The application itself, for seeds and migrations: no permission is checked.
- `type Within<Kind extends string`: Where the thing being acted on sits, every level your application knows: `{ client: "7", project: "42" }`.

### `@tropicalhub/kit-access/policy`

- `interface Access<Permission extends string`: What one person may do.
- `function defineAccess<`: Declares every permission of the application.
- `interface Grant`: Permissions a person holds, everywhere (`scope: null`) or inside one scope.
- `interface PermissionDeclaration<Kind extends string`
- `type PermissionOf<P>`
- `interface Policy<Permission extends string`
- `type Reach`: What a list may show: everything, or only what sits in these ids.
- `interface Scope<Kind extends string`: One place a role may be limited to: `{ kind: "project", id: "42" }`.
- `type ScopeKindOf<P>`
- `type Within<Kind extends string`: Where the thing being acted on sits, every level your application knows: `{ client: "7", project: "42" }`.

### `@tropicalhub/kit-access/postgres`

- `function createPostgresAccessStore(`: The access store on Postgres.
- `interface PostgresAccessStoreOptions`

### `@tropicalhub/kit-access/testing`

- `interface AccessConformanceSetup`
- `function runAccessConformance(`: Declares the rules of roles and holders against `setup`, in the file of the test that calls it.

<!-- exports:end -->

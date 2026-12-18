// Roles that people edit, and who holds them. The rules a hand-written version tends to miss are here:
//  - nobody gives or takes away what they do not hold themselves, so managing people is not a way up;
//  - the owner role holds every permission, is never edited, and always has somebody active;
//  - every change is serialized, decided on what is committed, and leaves a line in the history.
import { AccessDeclarationError, AccessError } from "./errors.ts";
import type { Access, Grant, Policy, Scope, Within } from "./policy.ts";
import {
  type AccessLogEntry,
  type AccessStore,
  type AccessWriter,
  type Assignment,
  type AssignmentFilter,
  isSameScope,
  OWNER_ROLE_ID,
  type RoleRecord,
} from "./store.ts";

/** The application itself, for seeds and migrations: no permission is checked. A symbol, so that no session can be mistaken for it. */
export const SYSTEM: unique symbol = Symbol("kit-access system");
export type Actor = string | typeof SYSTEM;

export interface AccessOptions<Permission extends string, Transaction> {
  store: AccessStore<Transaction>;
  /** Permission that lets somebody create, edit and delete roles. Roles are shared by all, so it counts only when held everywhere. */
  manageRoles: Permission;
  /** Permission that lets somebody give and take roles, in the places where they hold it. */
  manageMembers: Permission;
  /**
   * What the ids of your people look like. They are compared as text, and a `uuid` column also finds a person by an id written in
   * capitals: with `"uuid"`, any other way of writing it is refused with a `TypeError` instead of being taken for somebody else.
   * Default `"text"`: any text.
   */
  subjectIds?: "uuid" | "text";
  /** Tests only: the clock. */
  now?: () => Date;
}

/**
 * `permissions` is the whole list, for a form that saves everything together. A switch for each permission sends `add` or `remove`:
 * they apply to what the role has at that moment, so two people who change it at once do not undo each other.
 */
export type RoleChanges<Permission extends string> = { name?: string } & (
  | { permissions?: readonly Permission[]; add?: never; remove?: never }
  | { permissions?: never; add?: readonly Permission[]; remove?: readonly Permission[] }
);

/** A person whose access may have changed: tell their screen, in the same transaction. */
export interface Affected {
  subjectId: string;
  version: number;
}

export interface ChangeOptions<Transaction> {
  /** Who is asking, from the session. */
  by: Actor;
  /** Joins your transaction, so the change and the event that announces it commit together. */
  transaction?: Transaction;
}

export interface RoleView<Permission extends string = string> {
  id: string;
  name: string;
  /** Only what the code declares. `"all"` for the owner role. */
  permissions: "all" | Permission[];
  version: number;
}

export interface AccessManager<Permission extends string, Kind extends string, Transaction> {
  /** What this person may do now: nothing when unknown or suspended. One read; ask once per request. */
  of(subjectId: string): Promise<Access<Permission, Kind> & { version: number }>;
  roles(): Promise<RoleView<Permission>[]>;
  assignments(filter?: AssignmentFilter): Promise<Assignment[]>;
  history(limit?: number): Promise<AccessLogEntry[]>;
  /** Permissions some role still lists and the code no longer declares. They do nothing; log them at boot. */
  undeclared(): Promise<{ roleId: string; permissions: string[] }[]>;

  createRole(
    input: { id?: string; name: string; permissions: readonly Permission[] },
    options: ChangeOptions<Transaction>,
  ): Promise<{ role: RoleView<Permission> }>;
  updateRole(
    roleId: string,
    changes: RoleChanges<Permission>,
    options: ChangeOptions<Transaction>,
  ): Promise<{ role: RoleView<Permission>; affected: Affected[] }>;
  deleteRole(roleId: string, options: ChangeOptions<Transaction>): Promise<void>;

  /** Gives the role, everywhere or in one scope. Giving it again changes nothing. */
  assign(
    input: { subjectId: string; roleId: string; scope?: Scope<Kind> | null },
    options: ChangeOptions<Transaction>,
  ): Promise<{ affected: Affected[] }>;
  unassign(
    input: { subjectId: string; roleId: string; scope?: Scope<Kind> | null },
    options: ChangeOptions<Transaction>,
  ): Promise<{ affected: Affected[] }>;
  /**
   * Turns off everything a person holds, keeping the roles for `restore`. Call both with your own "disable" and "enable", in the same
   * transaction. It is taking (or giving back) all of it at once, so it asks for `manageMembers` everywhere and for what they hold.
   */
  suspend(
    subjectId: string,
    options: ChangeOptions<Transaction>,
  ): Promise<{ affected: Affected[] }>;
  restore(
    subjectId: string,
    options: ChangeOptions<Transaction>,
  ): Promise<{ affected: Affected[] }>;
  /** Takes all that a person you deleted holds. Only the id stays, in the history and with its version. */
  forget(subjectId: string, options: ChangeOptions<Transaction>): Promise<{ affected: Affected[] }>;
  /** Removes from the roles what `undeclared` lists. Owners only: until then, only an owner gives those roles. */
  dropUndeclared(options: ChangeOptions<Transaction>): Promise<void>;
}

const MAX_NAME_LENGTH = 80;

/**
 * Refused here, before a store sees it: a missing id would match everybody in a filter, and broken Unicode is stored as one same
 * character, which would make two people one.
 */
function checkId(what: string, id: string): void {
  if (typeof id !== "string" || id === "" || id.includes("\0") || !id.isWellFormed())
    throw new TypeError(`${what} must be a non-empty string of valid text`);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const isSameName = (left: string, right: string) =>
  left.normalize("NFC").toLowerCase() === right.normalize("NFC").toLowerCase();

const grantOf = (role: RoleRecord, scope: Scope | null): Grant => ({
  permissions: role.id === OWNER_ROLE_ID ? "all" : role.permissions,
  scope,
});

/** Roles and their holders, over a policy and a store. */
export function createAccess<Permission extends string, Kind extends string, Transaction = never>(
  policy: Policy<Permission, Kind>,
  options: AccessOptions<Permission, Transaction>,
): AccessManager<Permission, Kind, Transaction> {
  const { store, manageRoles, manageMembers } = options;
  const now = options.now ?? (() => new Date());
  for (const [key, name] of Object.entries({ manageRoles, manageMembers }))
    if (!policy.isPermission(name))
      throw new AccessDeclarationError(
        `createAccess: ${key} is "${name}", which the policy does not declare.`,
      );

  function checkSubject(subjectId: string): void {
    checkId("subjectId", subjectId);
    if (options.subjectIds === "uuid" && !UUID.test(subjectId))
      throw new TypeError(
        "subjectId must be a UUID in lower case: pass the id your database returned, not the request's.",
      );
  }

  const undeclaredIn = (role: RoleRecord): string[] =>
    role.permissions.filter((name) => !policy.isPermission(name));

  const toView = (role: RoleRecord): RoleView<Permission> => ({
    id: role.id,
    name: role.name,
    permissions: role.id === OWNER_ROLE_ID ? "all" : policy.effective(role.permissions, null),
    version: role.version,
  });

  async function accessOf(
    reader: Pick<AccessWriter, "holdings">,
    subjectId: string,
  ): Promise<Access<Permission, Kind> & { version: number }> {
    checkSubject(subjectId);
    const found = await reader.holdings(subjectId);
    const held = found && !found.subject.isSuspended ? found.held : [];
    return {
      ...policy.access(held.map(({ role, scope }) => grantOf(role, scope))),
      version: found?.subject.version ?? 0,
    };
  }

  /** Read inside the exclusive section: a person who lost the right a moment ago is refused here. */
  const actorOf = async (writer: AccessWriter, by: Actor) =>
    by === SYSTEM ? policy.access([{ permissions: "all", scope: null }]) : accessOf(writer, by);

  const withinOf = (scope: Scope | null): Within<Kind> | undefined =>
    scope ? ({ [scope.kind]: scope.id } as Within<Kind>) : undefined;

  function requireAll(
    actor: Access<Permission, Kind>,
    permissions: readonly Permission[],
    scope: Scope | null,
  ): void {
    const within = withinOf(scope);
    if (!permissions.every((permission) => actor.can(permission, within)))
      throw new AccessError("forbidden");
  }

  /**
   * The actor holds, in that place, all that the role lists: also what does nothing there today, because a later release may make it
   * count. For the same reason only an owner covers the owner role, or gives one with permissions the code does not declare now.
   * Taking such a role away gives nobody anything, so it stays open to who manages people.
   */
  function requireCovers(
    actor: Access<Permission, Kind>,
    role: RoleRecord,
    scope: Scope | null,
    change: "give" | "take",
  ): void {
    if (actor.isOwner) return;
    if (role.id === OWNER_ROLE_ID || (change === "give" && undeclaredIn(role).length > 0))
      throw new AccessError("forbidden");
    requireAll(actor, policy.effective(role.permissions, null), scope);
  }

  async function requireAnotherOwner(writer: AccessWriter, leavingId: string): Promise<void> {
    for (const { subjectId } of await writer.assignments({ roleId: OWNER_ROLE_ID })) {
      if (subjectId === leavingId) continue;
      if (!(await writer.subject(subjectId))?.isSuspended) return;
    }
    throw new AccessError("last_owner");
  }

  async function findRole(writer: AccessWriter, roleId: string): Promise<RoleRecord> {
    checkId("roleId", roleId);
    const role = await writer.role(roleId);
    if (!role) throw new AccessError("unknown_role");
    return role;
  }

  async function readName(writer: AccessWriter, given: string, roleId: string): Promise<string> {
    const name = given.trim().normalize("NFC");
    if (name === "" || name.length > MAX_NAME_LENGTH) throw new AccessError("invalid_role_name");
    const isTaken = (await writer.roles()).some(
      (role) => role.id !== roleId && isSameName(role.name, name),
    );
    if (isTaken) throw new AccessError("role_name_taken");
    return name;
  }

  function readPermissions(given: readonly string[]): Permission[] {
    if (!given.every((name) => policy.isPermission(name)))
      throw new AccessError("unknown_permission");
    return policy.effective(given, null);
  }

  function readScope(scope: Scope | null | undefined): Scope | null {
    if (scope === null || scope === undefined) return null;
    checkId("scope.kind", scope.kind);
    checkId("scope.id", scope.id);
    return { kind: scope.kind, id: scope.id };
  }

  const record = (
    writer: AccessWriter,
    by: Actor,
    entry: Pick<AccessLogEntry, "action"> & Partial<AccessLogEntry>,
  ) =>
    writer.appendLog({
      at: now(),
      actorId: by === SYSTEM ? null : by,
      subjectId: null,
      roleId: null,
      scope: null,
      added: [],
      removed: [],
      ...entry,
    });

  async function touch(
    writer: AccessWriter,
    subjectId: string,
    changes?: { isSuspended: boolean },
  ): Promise<Affected> {
    const { version } = await writer.touchSubject(subjectId, changes);
    return { subjectId, version };
  }

  async function holds(writer: AccessWriter, assignment: Assignment): Promise<boolean> {
    const held = await writer.assignments({
      subjectId: assignment.subjectId,
      roleId: assignment.roleId,
    });
    return held.some(({ scope }) => isSameScope(scope, assignment.scope));
  }

  /** What anyone needs to act on a whole person: `manageMembers` everywhere and all that the person holds. */
  async function requireCoversPerson(
    writer: AccessWriter,
    by: Actor,
    subjectId: string,
    change: "give" | "take",
  ): Promise<{ isOwner: boolean; held: { role: RoleRecord; scope: Scope | null }[] }> {
    const actor = await actorOf(writer, by);
    requireAll(actor, [manageMembers], null);
    checkSubject(subjectId);
    const held = (await writer.holdings(subjectId))?.held ?? [];
    for (const { role, scope } of held) requireCovers(actor, role, scope, change);
    return { isOwner: held.some(({ role }) => role.id === OWNER_ROLE_ID), held };
  }

  const setSuspended = (
    subjectId: string,
    isSuspended: boolean,
    { by, transaction }: ChangeOptions<Transaction>,
  ) =>
    store.exclusive(async (writer) => {
      const change = isSuspended ? "take" : "give";
      const { isOwner } = await requireCoversPerson(writer, by, subjectId, change);
      if (((await writer.subject(subjectId))?.isSuspended ?? false) === isSuspended)
        return { affected: [] };
      if (isOwner && isSuspended) await requireAnotherOwner(writer, subjectId);
      const affected = [await touch(writer, subjectId, { isSuspended })];
      const action = isSuspended ? "subject.suspended" : "subject.restored";
      await record(writer, by, { action, subjectId });
      return { affected };
    }, transaction);

  return {
    of: (subjectId) => accessOf(store, subjectId),
    roles: async () => (await store.roles()).map(toView),
    async assignments(filter = {}) {
      if (filter.subjectId !== undefined) checkSubject(filter.subjectId);
      return store.assignments(filter);
    },
    history: (limit = 100) => store.log(Math.max(0, Math.trunc(limit) || 0)),
    async undeclared() {
      return (await store.roles()).flatMap((role) => {
        const permissions = undeclaredIn(role);
        return permissions.length > 0 ? [{ roleId: role.id, permissions }] : [];
      });
    },

    createRole: (input, { by, transaction }) =>
      store.exclusive(async (writer) => {
        const actor = await actorOf(writer, by);
        requireAll(actor, [manageRoles], null);
        const permissions = readPermissions(input.permissions);
        requireAll(actor, permissions, null);
        const id = input.id ?? crypto.randomUUID();
        checkId("id", id);
        // A deleted role does not come back: screens and caches would take version 1 for older than what they know.
        if ((await writer.role(id)) || (await writer.wasRoleDeleted?.(id)))
          throw new AccessError("role_exists");
        const role = { id, name: await readName(writer, input.name, id), permissions, version: 1 };
        await writer.putRole(role);
        await record(writer, by, { action: "role.created", roleId: id, added: permissions });
        return { role: toView(role) };
      }, transaction),

    updateRole: (roleId, changes, { by, transaction }) =>
      store.exclusive(async (writer) => {
        const actor = await actorOf(writer, by);
        requireAll(actor, [manageRoles], null);
        const role = await findRole(writer, roleId);
        if (role.id === OWNER_ROLE_ID) throw new AccessError("owner_is_fixed");
        const before = policy.effective(role.permissions, null);
        const after = readPermissions(
          changes.permissions ?? [...before, ...(changes.add ?? [])],
        ).filter((permission) => !changes.remove?.includes(permission));
        const added = after.filter((permission) => !before.includes(permission));
        const removed = before.filter((permission) => !after.includes(permission));
        requireAll(actor, [...added, ...removed], null);
        const name =
          changes.name === undefined ? role.name : await readName(writer, changes.name, roleId);
        const hasNewPermissions = added.length + removed.length > 0;
        if (!hasNewPermissions && name === role.name) return { role: toView(role), affected: [] };

        const next = {
          ...role,
          name,
          // What the code does not declare now is kept: the screen that sent this never showed it. `dropUndeclared` removes it.
          permissions: [...after, ...undeclaredIn(role)],
          version: role.version + 1,
        };
        await writer.putRole(next);
        await record(writer, by, { action: "role.updated", roleId, added, removed });
        const affected: Affected[] = [];
        if (hasNewPermissions) {
          const holders = (await writer.assignments({ roleId })).map(({ subjectId }) => subjectId);
          for (const subjectId of new Set(holders)) affected.push(await touch(writer, subjectId));
        }
        return { role: toView(next), affected };
      }, transaction),

    deleteRole: (roleId, { by, transaction }) =>
      store.exclusive(async (writer) => {
        const actor = await actorOf(writer, by);
        requireAll(actor, [manageRoles], null);
        const role = await findRole(writer, roleId);
        if (role.id === OWNER_ROLE_ID) throw new AccessError("owner_is_fixed");
        requireCovers(actor, role, null, "take");
        if ((await writer.assignments({ roleId })).length > 0) throw new AccessError("role_in_use");
        await writer.deleteRole(roleId);
        await record(writer, by, {
          action: "role.deleted",
          roleId,
          removed: policy.effective(role.permissions, null),
        });
      }, transaction),

    assign: ({ subjectId, roleId, ...input }, { by, transaction }) =>
      store.exclusive(async (writer) => {
        const scope = readScope(input.scope);
        if (scope && !policy.isScope(scope.kind)) throw new AccessError("unknown_scope");
        checkSubject(subjectId);
        const actor = await actorOf(writer, by);
        requireAll(actor, [manageMembers], scope);
        const role = await findRole(writer, roleId);
        if (role.id === OWNER_ROLE_ID && scope) throw new AccessError("owner_is_everywhere");
        requireCovers(actor, role, scope, "give");
        const assignment = { subjectId, roleId, scope };
        if (await holds(writer, assignment)) return { affected: [] };
        const affected = [await touch(writer, subjectId)];
        await writer.addAssignment(assignment);
        await record(writer, by, { action: "role.assigned", ...assignment });
        return { affected };
      }, transaction),

    unassign: ({ subjectId, roleId, ...input }, { by, transaction }) =>
      store.exclusive(async (writer) => {
        // A kind of scope the code no longer declares is accepted here: what was given there must be possible to take back.
        const scope = readScope(input.scope);
        checkSubject(subjectId);
        const actor = await actorOf(writer, by);
        requireAll(actor, [manageMembers], scope);
        const role = await findRole(writer, roleId);
        requireCovers(actor, role, scope, "take");
        const assignment = { subjectId, roleId, scope };
        if (!(await holds(writer, assignment))) return { affected: [] };
        if (role.id === OWNER_ROLE_ID) await requireAnotherOwner(writer, subjectId);
        await writer.removeAssignment(assignment);
        const affected = [await touch(writer, subjectId)];
        await record(writer, by, { action: "role.unassigned", ...assignment });
        return { affected };
      }, transaction),

    suspend: (subjectId, change) => setSuspended(subjectId, true, change),
    restore: (subjectId, change) => setSuspended(subjectId, false, change),

    forget: (subjectId, { by, transaction }) =>
      store.exclusive(async (writer) => {
        const { isOwner, held } = await requireCoversPerson(writer, by, subjectId, "take");
        if (!(await writer.subject(subjectId))) return { affected: [] };
        if (isOwner) await requireAnotherOwner(writer, subjectId);
        for (const { role, scope } of held)
          await writer.removeAssignment({ subjectId, roleId: role.id, scope });
        const affected = [await touch(writer, subjectId, { isSuspended: false })];
        await record(writer, by, { action: "subject.forgotten", subjectId });
        return { affected };
      }, transaction),

    dropUndeclared: ({ by, transaction }) =>
      store.exclusive(async (writer) => {
        if (!(await actorOf(writer, by)).isOwner) throw new AccessError("forbidden");
        for (const role of await writer.roles()) {
          const removed = undeclaredIn(role);
          if (removed.length === 0) continue;
          const permissions = policy.effective(role.permissions, null);
          await writer.putRole({ ...role, permissions, version: role.version + 1 });
          await record(writer, by, { action: "role.updated", roleId: role.id, removed });
        }
      }, transaction),
  };
}

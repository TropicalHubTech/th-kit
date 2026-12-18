// Where roles live and who holds them. A store only keeps and answers: every rule is in `access.ts`, written once for all stores.
import type { Scope } from "./policy.ts";

/** The role that holds every permission. Always there, in every store. */
export const OWNER_ROLE_ID = "owner";

export interface RoleRecord {
  id: string;
  name: string;
  /** May list permissions the code no longer declares. Empty for the owner role, which holds them all. */
  permissions: string[];
  /** Goes up by one with each change. */
  version: number;
}

export interface Assignment {
  subjectId: string;
  roleId: string;
  scope: Scope | null;
}

export interface SubjectRecord {
  id: string;
  isSuspended: boolean;
  /** Goes up by one whenever what the person may do may have changed, and never starts again. */
  version: number;
}

export type AccessAction =
  | "role.created"
  | "role.updated"
  | "role.deleted"
  | "role.assigned"
  | "role.unassigned"
  | "subject.suspended"
  | "subject.restored"
  | "subject.forgotten";

/** One line of the history. Ids and permission names only: no person's name, no address. */
export interface AccessLogEntry {
  at: Date;
  /** Null: the application itself (a migration, a seed). */
  actorId: string | null;
  action: AccessAction;
  subjectId: string | null;
  roleId: string | null;
  scope: Scope | null;
  added: string[];
  removed: string[];
}

export interface AssignmentFilter {
  subjectId?: string;
  roleId?: string;
  scope?: Scope | null;
}

export interface AccessReader {
  role(id: string): Promise<RoleRecord | null>;
  /** Every role, the owner included. */
  roles(): Promise<RoleRecord[]>;
  subject(id: string): Promise<SubjectRecord | null>;
  assignments(filter: AssignmentFilter): Promise<Assignment[]>;
  /** The person and everything they hold, in one read: it runs on every request. Null when nothing is known of them. */
  holdings(subjectId: string): Promise<{
    subject: SubjectRecord;
    held: { role: RoleRecord; scope: Scope | null }[];
  } | null>;
  /** Newest first. */
  log(limit: number): Promise<AccessLogEntry[]>;
}

export interface AccessWriter extends AccessReader {
  /**
   * Whether the history says that a role with this id existed and was deleted. Optional only for stores written before it: without it
   * a deleted id can be used again, and the conformance suite fails.
   */
  wasRoleDeleted?(id: string): Promise<boolean>;
  putRole(role: RoleRecord): Promise<void>;
  deleteRole(id: string): Promise<void>;
  addAssignment(assignment: Assignment): Promise<void>;
  removeAssignment(assignment: Assignment): Promise<void>;
  /** Creates the person when unknown (version 1), or raises the version. */
  touchSubject(id: string, changes?: { isSuspended: boolean }): Promise<SubjectRecord>;
  appendLog(entry: AccessLogEntry): Promise<void>;
}

/** `memory` and `postgres` implement it; `runAccessConformance` proves one of your own. */
export interface AccessStore<Transaction = never> extends AccessReader {
  /**
   * Runs `work` alone: no other `exclusive` starts before this one is committed, and `work` sees everything committed before it. With
   * `transaction` it joins the caller's, so the change commits (or not) with the rest of what the caller writes.
   */
  exclusive<T>(work: (writer: AccessWriter) => Promise<T>, transaction?: Transaction): Promise<T>;
}

export const isSameScope = (left: Scope | null, right: Scope | null): boolean =>
  left?.kind === right?.kind && left?.id === right?.id;

/** For tests and local development. It lives in one process. */
export function createMemoryAccessStore(): AccessStore {
  const roles = new Map<string, RoleRecord>([
    [OWNER_ROLE_ID, { id: OWNER_ROLE_ID, name: "Owner", permissions: [], version: 1 }],
  ]);
  const subjects = new Map<string, SubjectRecord>();
  let assignments: Assignment[] = [];
  const entries: AccessLogEntry[] = [];
  let tail: Promise<unknown> = Promise.resolve();

  const matches = (filter: AssignmentFilter) => (one: Assignment) =>
    (filter.subjectId === undefined || one.subjectId === filter.subjectId) &&
    (filter.roleId === undefined || one.roleId === filter.roleId) &&
    (filter.scope === undefined || isSameScope(one.scope, filter.scope));

  const writer: AccessWriter = {
    wasRoleDeleted: async (id) =>
      entries.some(({ action, roleId }) => action === "role.deleted" && roleId === id),
    role: async (id) => structuredClone(roles.get(id) ?? null),
    roles: async () => structuredClone([...roles.values()]),
    subject: async (id) => structuredClone(subjects.get(id) ?? null),
    assignments: async (filter) => structuredClone(assignments.filter(matches(filter))),
    async holdings(subjectId) {
      const subject = subjects.get(subjectId);
      if (!subject) return null;
      const held = assignments.filter(matches({ subjectId })).flatMap(({ roleId, scope }) => {
        const role = roles.get(roleId);
        return role ? [{ role, scope }] : [];
      });
      return structuredClone({ subject, held });
    },
    log: async (limit) => structuredClone(entries.toReversed().slice(0, limit)),
    async putRole(role) {
      roles.set(role.id, structuredClone(role));
    },
    async deleteRole(id) {
      roles.delete(id);
    },
    async addAssignment(assignment) {
      assignments.push(structuredClone(assignment));
    },
    async removeAssignment(assignment) {
      const isIt = matches(assignment);
      assignments = assignments.filter((one) => !isIt(one));
    },
    async touchSubject(id, changes) {
      const known = subjects.get(id) ?? { id, isSuspended: false, version: 0 };
      const next = { ...known, ...changes, version: known.version + 1 };
      subjects.set(id, next);
      return { ...next };
    },
    async appendLog(entry) {
      entries.push(structuredClone(entry));
    },
  };
  return {
    ...writer,
    exclusive(work) {
      const result = tail.then(() => work(writer));
      tail = result.catch(() => null);
      return result;
    },
  };
}

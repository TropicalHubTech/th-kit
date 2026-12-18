// The Postgres store. Tables: `sql/access.sql` (shipped in the package, idempotent).
import type { SQL } from "bun";
import type { Scope } from "./policy.ts";
import type {
  AccessAction,
  AccessReader,
  AccessStore,
  AccessWriter,
  RoleRecord,
  SubjectRecord,
} from "./store.ts";

type Row = Record<string, unknown>;

const toRole = (row: Row): RoleRecord => ({
  id: row.id as string,
  name: row.name as string,
  permissions: [...(row.permissions as string[])],
  version: Number(row.version),
});

const toSubject = (row: Row): SubjectRecord => ({
  id: row.id as string,
  isSuspended: row.is_suspended as boolean,
  version: Number(row.version),
});

const toScope = (row: Row): Scope | null =>
  row.scope_kind === "" ? null : { kind: row.scope_kind as string, id: row.scope_id as string };

const createReader = (sql: SQL): AccessReader => ({
  async role(id) {
    const [row] = (await sql`SELECT * FROM kit_access_roles WHERE id = ${id}`) as Row[];
    return row ? toRole(row) : null;
  },
  async roles() {
    const rows = (await sql`SELECT * FROM kit_access_roles ORDER BY created_at, id`) as Row[];
    return rows.map(toRole);
  },
  async subject(id) {
    const [row] = (await sql`SELECT * FROM kit_access_subjects WHERE id = ${id}`) as Row[];
    return row ? toSubject(row) : null;
  },
  async assignments({ subjectId = null, roleId = null, scope }) {
    const kind = scope === undefined ? null : (scope?.kind ?? "");
    const rows = (await sql`SELECT * FROM kit_access_assignments
      WHERE (${subjectId}::text IS NULL OR subject_id = ${subjectId})
        AND (${roleId}::text IS NULL OR role_id = ${roleId})
        AND (${kind}::text IS NULL OR (scope_kind = ${kind} AND scope_id = ${scope?.id ?? ""}))
      ORDER BY created_at, subject_id, role_id`) as Row[];
    return rows.map((row) => ({
      subjectId: row.subject_id as string,
      roleId: row.role_id as string,
      scope: toScope(row),
    }));
  },
  async holdings(subjectId) {
    const rows =
      (await sql`SELECT subject.id AS subject_id, subject.is_suspended, subject.version AS subject_version,
        role.id, role.name, role.permissions, role.version, held.scope_kind, held.scope_id
      FROM kit_access_subjects subject
      LEFT JOIN kit_access_assignments held ON held.subject_id = subject.id
      LEFT JOIN kit_access_roles role ON role.id = held.role_id
      WHERE subject.id = ${subjectId}`) as Row[];
    const [first] = rows;
    if (!first) return null;
    return {
      subject: toSubject({
        id: first.subject_id,
        is_suspended: first.is_suspended,
        version: first.subject_version,
      }),
      held: rows
        .filter((row) => row.id !== null)
        .map((row) => ({ role: toRole(row), scope: toScope(row) })),
    };
  },
  async log(limit) {
    const rows = (await sql`SELECT * FROM kit_access_log ORDER BY id DESC LIMIT ${limit}`) as Row[];
    return rows.map((row) => ({
      at: new Date(row.at as string),
      actorId: row.actor_id as string | null,
      action: row.action as AccessAction,
      subjectId: row.subject_id as string | null,
      roleId: row.role_id as string | null,
      scope: toScope(row),
      added: [...(row.added as string[])],
      removed: [...(row.removed as string[])],
    }));
  },
});

const createWriter = (tx: SQL): AccessWriter => ({
  ...createReader(tx),
  async wasRoleDeleted(id) {
    const rows = (await tx`SELECT 1 FROM kit_access_log
      WHERE role_id = ${id} AND action = 'role.deleted' LIMIT 1`) as Row[];
    return rows.length > 0;
  },
  async putRole(role) {
    await tx`INSERT INTO kit_access_roles (id, name, permissions, version)
      VALUES (${role.id}, ${role.name}, ${tx.array(role.permissions, "TEXT")}, ${role.version})
      ON CONFLICT (id) DO UPDATE
        SET name = excluded.name, permissions = excluded.permissions, version = excluded.version`;
  },
  async deleteRole(id) {
    await tx`DELETE FROM kit_access_roles WHERE id = ${id}`;
  },
  async addAssignment({ subjectId, roleId, scope }) {
    await tx`INSERT INTO kit_access_assignments (subject_id, role_id, scope_kind, scope_id)
      VALUES (${subjectId}, ${roleId}, ${scope?.kind ?? ""}, ${scope?.id ?? ""})`;
  },
  async removeAssignment({ subjectId, roleId, scope }) {
    await tx`DELETE FROM kit_access_assignments WHERE subject_id = ${subjectId} AND role_id = ${roleId}
      AND scope_kind = ${scope?.kind ?? ""} AND scope_id = ${scope?.id ?? ""}`;
  },
  async touchSubject(id, changes) {
    const isSuspended = changes?.isSuspended ?? null;
    const [row] = (await tx`INSERT INTO kit_access_subjects (id, is_suspended)
      VALUES (${id}, coalesce(${isSuspended}::boolean, false))
      ON CONFLICT (id) DO UPDATE SET version = kit_access_subjects.version + 1,
        is_suspended = coalesce(${isSuspended}::boolean, kit_access_subjects.is_suspended)
      RETURNING *`) as Row[];
    return toSubject(row as Row);
  },
  async appendLog(entry) {
    await tx`INSERT INTO kit_access_log (at, actor_id, action, subject_id, role_id, scope_kind, scope_id, added, removed)
      VALUES (${entry.at}, ${entry.actorId}, ${entry.action}, ${entry.subjectId}, ${entry.roleId},
        ${entry.scope?.kind ?? ""}, ${entry.scope?.id ?? ""}, ${tx.array(entry.added, "TEXT")}, ${tx.array(entry.removed, "TEXT")})`;
  },
});

const LOCK_NOT_AVAILABLE = "55P03";

export interface PostgresAccessStoreOptions {
  /** How long a change that opens its own transaction waits for its turn. Default 10 seconds. */
  lockTimeoutMs?: number;
}

/** Changes started together in one transaction queue here. Shared by every store of the process. */
const tails = new WeakMap<SQL, Promise<unknown>>();

/**
 * Waits for the turn and marks the transaction as busy until `endTurn`. The lock belongs to the transaction, so by itself it does not
 * separate two changes inside the same one; the mark does, wherever the second comes from (another store, a savepoint).
 *
 * The mark lasts as long as the transaction: not finding it in the next statement means there is none, and no lock either. The lock is
 * a statement of its own because only statements that start after it see what its previous holder committed. That is true under READ
 * COMMITTED alone, so a transaction with a frozen snapshot is refused instead of trusted.
 */
async function takeTurn(tx: SQL): Promise<void> {
  const mark = crypto.randomUUID();
  await tx`SELECT pg_advisory_xact_lock(hashtextextended('kit_access', 0)),
    set_config('kit_access.turn', coalesce(nullif(current_setting('kit_access.turn', true), ''), ${mark}), true)`;
  const [row] = (await tx`SELECT current_setting('kit_access.turn', true) AS mark,
    current_setting('transaction_isolation') AS level`) as Row[];
  if (!row?.mark)
    throw new Error(
      "kit-access: `transaction` is not a transaction. Pass the one that sql.begin gives to its callback, never the pool.",
    );
  if (row.mark !== mark)
    throw new Error(
      "kit-access: another change is still running in this transaction. Wait for it before starting the next.",
    );
  if (row.level === "read committed") return;
  await endTurn(tx);
  throw new Error(
    `kit-access: the transaction must be READ COMMITTED, got ${String(row.level)}. Open it with sql.begin("ISOLATION LEVEL READ COMMITTED", ...).`,
  );
}

const endTurn = (tx: SQL) => tx`SELECT set_config('kit_access.turn', '', true)`;

/** The access store on Postgres. Pass a `Bun.SQL` pool; closing it stays with the caller. */
export function createPostgresAccessStore(
  sql: SQL,
  options: PostgresAccessStoreOptions = {},
): AccessStore<SQL> {
  const lockTimeout = `${options.lockTimeoutMs ?? 10_000}ms`;
  return {
    ...createReader(sql),
    async exclusive<T>(work: (writer: AccessWriter) => Promise<T>, transaction?: SQL): Promise<T> {
      const run = async (tx: SQL): Promise<T> => {
        await takeTurn(tx);
        try {
          const result = await work(createWriter(tx));
          await endTurn(tx);
          return result;
        } catch (error) {
          // A refusal leaves the transaction usable. After a database error it is aborted, and the mark goes with it.
          await endTurn(tx).catch(() => null);
          throw error;
        }
      };
      if (transaction) {
        const result = (tails.get(transaction) ?? Promise.resolve()).then(() => run(transaction));
        tails.set(
          transaction,
          result.catch(() => null),
        );
        return result;
      }
      try {
        return (await sql.begin("ISOLATION LEVEL READ COMMITTED", async (tx) => {
          await tx`SELECT set_config('lock_timeout', ${lockTimeout}, true)`;
          return run(tx);
        })) as T;
      } catch (error) {
        if ((error as { errno?: string }).errno !== LOCK_NOT_AVAILABLE) throw error;
        throw new Error(
          "kit-access: another transaction kept the lock for too long. If it is your own, pass it as `transaction`.",
          { cause: error },
        );
      }
    },
  };
}

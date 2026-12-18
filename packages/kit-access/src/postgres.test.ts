import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createAccess, SYSTEM } from "./access.ts";
import { defineAccess } from "./policy.ts";
import { createPostgresAccessStore } from "./postgres.ts";
import { OWNER_ROLE_ID } from "./store.ts";
import { runAccessConformance } from "./testing.ts";

const url = Bun.env.TEST_DATABASE_URL;
const sql = (url ? new Bun.SQL(url) : undefined) as InstanceType<typeof Bun.SQL>;

const clean = async () => {
  await sql`TRUNCATE kit_access_assignments, kit_access_subjects, kit_access_log`;
  await sql`DELETE FROM kit_access_roles WHERE id <> ${OWNER_ROLE_ID}`;
};

beforeAll(async () => {
  if (url) await sql.unsafe(await Bun.file(new URL("../sql/access.sql", import.meta.url)).text());
});
afterAll(async () => {
  if (url) await sql.close();
});

runAccessConformance(
  "postgres",
  async () => {
    await clean();
    return { store: createPostgresAccessStore(sql) };
  },
  !url,
);

describe.skipIf(!url)("inside the caller's transaction", () => {
  const policy = defineAccess({ permissions: { "roles.manage": {}, "members.manage": {} } });
  const create = () =>
    createAccess(policy, {
      store: createPostgresAccessStore(sql),
      manageRoles: "roles.manage",
      manageMembers: "members.manage",
    });
  const assignment = { subjectId: "sam", roleId: OWNER_ROLE_ID };

  test("a change goes away with the rest when the caller rolls back", async () => {
    await clean();
    const access = create();
    const work = sql.begin("ISOLATION LEVEL READ COMMITTED", async (transaction) => {
      await access.assign(assignment, { by: SYSTEM, transaction });
      throw new Error("the caller failed");
    });
    await expect(work).rejects.toThrow("the caller failed");
    expect((await access.of("sam")).isOwner).toBe(false);
    expect(await access.history()).toEqual([]);
  });

  test("a transaction with a frozen snapshot is refused: it could not see the last owner leave", async () => {
    await clean();
    const access = create();
    const work = sql.begin("ISOLATION LEVEL REPEATABLE READ", (transaction) =>
      access.assign(assignment, { by: SYSTEM, transaction }),
    );
    await expect(work).rejects.toThrow("READ COMMITTED");
  });

  const owners = async (access: ReturnType<typeof create>) =>
    (await access.assignments({ roleId: OWNER_ROLE_ID })).length;
  const twoOwners = async () => {
    await clean();
    const access = create();
    await access.assign(assignment, { by: SYSTEM });
    await access.assign({ ...assignment, subjectId: "kim" }, { by: SYSTEM });
    return access;
  };

  test("two changes started together in one transaction still take turns", async () => {
    const access = await twoOwners();
    const answers = await sql.begin("ISOLATION LEVEL READ COMMITTED", (transaction) =>
      Promise.allSettled(
        ["sam", "kim"].map((subjectId) =>
          access.unassign({ ...assignment, subjectId }, { by: SYSTEM, transaction }),
        ),
      ),
    );
    expect(answers.map(({ status }) => status)).toEqual(["fulfilled", "rejected"]);
    expect(await owners(access)).toBe(1);
  });

  test("two stores cannot change access at once inside one transaction, however their steps interleave", async () => {
    for (const ticks of [0, 5, 10, 12, 16, 25, 26, 27, 37]) {
      const first = await twoOwners();
      const second = create();
      await sql
        .begin("ISOLATION LEVEL READ COMMITTED", async (transaction) => {
          const leave = (access: typeof first, subjectId: string, tx: typeof transaction) =>
            access.unassign({ ...assignment, subjectId }, { by: SYSTEM, transaction: tx });
          const one = leave(first, "sam", transaction);
          for (let tick = 0; tick < ticks; tick++) await Promise.resolve();
          const other = transaction.savepoint((inner) => leave(second, "kim", inner));
          await Promise.allSettled([one, other]);
        })
        .catch(() => null);
      expect(await owners(first)).toBeGreaterThan(0);
    }
  });

  test("a refusal leaves the transaction usable for the next change", async () => {
    const access = await twoOwners();
    await sql.begin("ISOLATION LEVEL READ COMMITTED", async (transaction) => {
      const refused = access.createRole(
        { name: " ", permissions: [] },
        { by: SYSTEM, transaction },
      );
      await expect(refused).rejects.toThrow("invalid_role_name");
      await access.unassign(assignment, { by: SYSTEM, transaction });
    });
    expect(await owners(access)).toBe(1);
  });

  test("a pool in the place of a transaction is refused: it would hold no lock", async () => {
    const access = await twoOwners();
    const answers = await Promise.allSettled(
      ["sam", "kim"].map((subjectId) =>
        access.unassign({ ...assignment, subjectId }, { by: SYSTEM, transaction: sql }),
      ),
    );
    for (const answer of answers)
      expect(String((answer as PromiseRejectedResult).reason)).toContain("not a transaction");
    expect(await owners(access)).toBe(2);
  });

  test("forgetting to pass the transaction that holds the lock ends in an error, not in a wait for ever", async () => {
    await clean();
    const access = createAccess(policy, {
      store: createPostgresAccessStore(sql, { lockTimeoutMs: 200 }),
      manageRoles: "roles.manage",
      manageMembers: "members.manage",
    });
    const work = sql.begin("ISOLATION LEVEL READ COMMITTED", async (transaction) => {
      await access.assign(assignment, { by: SYSTEM, transaction });
      await access.assign({ ...assignment, subjectId: "kim" }, { by: SYSTEM });
    });
    await expect(work).rejects.toThrow("pass it as `transaction`");
  });
});

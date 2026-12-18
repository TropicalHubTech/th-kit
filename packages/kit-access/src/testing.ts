// The rules every access store must keep. Run it against a store of your own: `runAccessConformance("mine", async () => ({ store }))`.
import { describe, expect, test } from "bun:test";
import { type Actor, createAccess, SYSTEM } from "./access.ts";
import type { AccessErrorCode } from "./errors.ts";
import { defineAccess } from "./policy.ts";
import { type AccessStore, OWNER_ROLE_ID } from "./store.ts";

export interface AccessConformanceSetup {
  /** A store with nothing in it but the owner role. */
  store: AccessStore<any>;
}

const policy = defineAccess({
  scopes: ["team"],
  permissions: {
    "roles.manage": {},
    "members.manage": { scopes: ["team"] },
    "reports.read": { scopes: ["team"] },
    "salaries.read": {},
  },
});

const everywhere = null;
const team = (id: string) => ({ kind: "team" as const, id });

async function refusal(work: Promise<unknown>): Promise<AccessErrorCode | "accepted"> {
  try {
    await work;
    return "accepted";
  } catch (error) {
    return (error as { code: AccessErrorCode }).code;
  }
}

/** Declares the rules of roles and holders against `setup`, in the file of the test that calls it. */
export function runAccessConformance(
  name: string,
  setup: () => Promise<AccessConformanceSetup>,
  skip = false,
) {
  const suite = skip ? describe.skip : describe;
  suite(`access conformance: ${name}`, () => {
    /** One owner, plus a lead who manages people and reads reports but knows nothing of salaries. */
    const harness = async () => {
      const { store } = await setup();
      const access = createAccess(policy, {
        store,
        manageRoles: "roles.manage",
        manageMembers: "members.manage",
      });
      const system = { by: SYSTEM } as const;
      const owner = { by: "owner-1" };
      await access.assign({ subjectId: "owner-1", roleId: OWNER_ROLE_ID }, system);
      const lead = await access.createRole(
        { id: "lead", name: "Lead", permissions: ["members.manage", "reports.read"] },
        owner,
      );
      const payroll = await access.createRole(
        { id: "payroll", name: "Payroll", permissions: ["salaries.read"] },
        owner,
      );
      await access.assign({ subjectId: "lead-1", roleId: lead.role.id }, owner);
      const give = (subjectId: string, roleId: string, by: Actor, scope = everywhere as any) =>
        access.assign({ subjectId, roleId, scope }, { by });
      const take = (subjectId: string, roleId: string, by: Actor, scope = everywhere as any) =>
        access.unassign({ subjectId, roleId, scope }, { by });
      return { access, store, system, owner, payroll, give, take };
    };

    test("a person holds the sum of their roles, and an unknown one nothing", async () => {
      const { access, give } = await harness();
      await give("sam", "lead", "owner-1");
      await give("sam", "payroll", "owner-1");
      const sam = await access.of("sam");
      expect(sam.can("reports.read")).toBe(true);
      expect(sam.can("salaries.read")).toBe(true);
      expect(sam.can("roles.manage")).toBe(false);
      expect((await access.of("nobody")).grants).toEqual([]);
    });

    test("a role limited to a team counts there only, and only for what can be limited", async () => {
      const { access, owner, give } = await harness();
      const mixed = ["reports.read", "salaries.read"] as const;
      await access.createRole({ id: "mixed", name: "Mixed", permissions: mixed }, owner);
      await give("sam", "mixed", "owner-1", team("a"));
      const sam = await access.of("sam");
      expect(sam.can("reports.read", { team: "a" })).toBe(true);
      expect(sam.can("reports.read", { team: "b" })).toBe(false);
      expect(sam.can("reports.read")).toBe(false);
      expect(sam.can("salaries.read", { team: "a" })).toBe(false);
      expect(sam.reach("reports.read", "team")).toEqual({ everywhere: false, ids: ["a"] });
    });

    test("nobody gives what they do not hold, to others or to themselves", async () => {
      const { access, give } = await harness();
      expect(await refusal(give("sam", "payroll", "lead-1"))).toBe("forbidden");
      expect(await refusal(give("lead-1", "payroll", "lead-1"))).toBe("forbidden");
      expect(await refusal(give("lead-1", OWNER_ROLE_ID, "lead-1"))).toBe("forbidden");
      expect(await refusal(give("sam", "lead", "lead-1"))).toBe("accepted");
      expect((await access.of("lead-1")).can("salaries.read")).toBe(false);
    });

    test("nobody takes away what they do not hold", async () => {
      const { give, take } = await harness();
      await give("sam", "payroll", "owner-1");
      expect(await refusal(take("sam", "payroll", "lead-1"))).toBe("forbidden");
      expect(await refusal(take("owner-1", OWNER_ROLE_ID, "lead-1"))).toBe("forbidden");
    });

    test("managing one team gives no say over another, nor everywhere", async () => {
      const { give } = await harness();
      await give("sam", "lead", "owner-1", team("a"));
      expect(await refusal(give("kim", "lead", "sam", team("a")))).toBe("accepted");
      expect(await refusal(give("kim", "lead", "sam", team("b")))).toBe("forbidden");
      expect(await refusal(give("kim", "lead", "sam"))).toBe("forbidden");
    });

    test("editing a role is no way around: what changes must be held by who changes it", async () => {
      const { access, owner, give } = await harness();
      await access.createRole(
        { id: "editor", name: "Editor", permissions: ["roles.manage"] },
        owner,
      );
      await give("sam", "editor", "owner-1");
      const sam = { by: "sam" };
      const widen = access.updateRole(
        "editor",
        { permissions: ["roles.manage", "salaries.read"] },
        sam,
      );
      expect(await refusal(widen)).toBe("forbidden");
      const strip = access.updateRole("payroll", { permissions: [] }, sam);
      expect(await refusal(strip)).toBe("forbidden");
      const invent = access.createRole({ name: "Mine", permissions: ["salaries.read"] }, sam);
      expect(await refusal(invent)).toBe("forbidden");
      expect(await refusal(access.updateRole("payroll", { name: "Pay" }, sam))).toBe("accepted");
      expect(
        await refusal(access.createRole({ name: "X", permissions: [] }, { by: "lead-1" })),
      ).toBe("forbidden");
    });

    test("editing a role reaches everyone who holds it, with a newer version each", async () => {
      const { access, owner, give } = await harness();
      await give("sam", "payroll", "owner-1");
      await give("kim", "payroll", "owner-1");
      const before = (await access.of("sam")).version;
      const changed = await access.updateRole("payroll", { permissions: ["reports.read"] }, owner);
      expect(changed.affected.map(({ subjectId }) => subjectId).sort()).toEqual(["kim", "sam"]);
      const sam = await access.of("sam");
      expect(sam.can("salaries.read")).toBe(false);
      expect(sam.can("reports.read")).toBe(true);
      expect(sam.version).toBeGreaterThan(before);
      const renamed = await access.updateRole("payroll", { name: "Finance" }, owner);
      expect(renamed.affected).toEqual([]);
    });

    test("the owner role is never edited, deleted or limited to a place", async () => {
      const { access, owner, give } = await harness();
      const edit = access.updateRole(OWNER_ROLE_ID, { permissions: [] }, owner);
      expect(await refusal(edit)).toBe("owner_is_fixed");
      expect(await refusal(access.deleteRole(OWNER_ROLE_ID, owner))).toBe("owner_is_fixed");
      expect(await refusal(give("sam", OWNER_ROLE_ID, "owner-1", team("a")))).toBe(
        "owner_is_everywhere",
      );
    });

    test("there is always an active owner", async () => {
      const { access, owner, give, take } = await harness();
      expect(await refusal(take("owner-1", OWNER_ROLE_ID, "owner-1"))).toBe("last_owner");
      expect(await refusal(access.suspend("owner-1", owner))).toBe("last_owner");
      await give("owner-2", OWNER_ROLE_ID, "owner-1");
      await access.suspend("owner-2", owner);
      // A suspended owner does not count as one.
      expect(await refusal(take("owner-1", OWNER_ROLE_ID, "owner-1"))).toBe("last_owner");
      await access.restore("owner-2", owner);
      expect(await refusal(take("owner-1", OWNER_ROLE_ID, "owner-1"))).toBe("accepted");
    });

    test("two owners stepping down at once leave one", async () => {
      const { access, give, take } = await harness();
      await give("owner-2", OWNER_ROLE_ID, "owner-1");
      const answers = await Promise.all([
        refusal(take("owner-1", OWNER_ROLE_ID, "owner-1")),
        refusal(take("owner-2", OWNER_ROLE_ID, "owner-2")),
      ]);
      expect(answers.toSorted()).toEqual(["accepted", "last_owner"]);
      expect(await access.assignments({ roleId: OWNER_ROLE_ID })).toHaveLength(1);
    });

    test("two owners removing each other at once: the first wins and the second no longer may", async () => {
      const { access, give, take } = await harness();
      await give("owner-2", OWNER_ROLE_ID, "owner-1");
      const answers = await Promise.all([
        refusal(take("owner-2", OWNER_ROLE_ID, "owner-1")),
        refusal(take("owner-1", OWNER_ROLE_ID, "owner-2")),
      ]);
      expect(answers.toSorted()).toEqual(["accepted", "forbidden"]);
      expect(await access.assignments({ roleId: OWNER_ROLE_ID })).toHaveLength(1);
    });

    test("what does nothing where it is given is still checked: a later release may make it count", async () => {
      const { access, store, owner, give, take } = await harness();
      const mixed = ["reports.read", "salaries.read"] as const;
      await access.createRole({ id: "mixed", name: "Mixed", permissions: mixed }, owner);
      await give("sam", "lead", "owner-1", team("a"));
      expect(await refusal(give("kim", "mixed", "sam", team("a")))).toBe("forbidden");
      await give("kim", "mixed", "owner-1", team("a"));
      expect(await refusal(take("kim", "mixed", "sam", team("a")))).toBe("forbidden");
      const leftover = { id: "lead", name: "Lead", version: 2 };
      await store.exclusive((writer) =>
        writer.putRole({ ...leftover, permissions: ["reports.read", "ledger.burn"] }),
      );
      expect(await refusal(give("kim", "lead", "lead-1"))).toBe("forbidden");
      expect(await refusal(give("kim", "lead", "owner-1"))).toBe("accepted");
      // Taking it away gives nobody anything: a permission renamed in the code must not stop people from being removed.
      expect(await refusal(take("kim", "lead", "lead-1"))).toBe("forbidden");
      await access.createRole(
        { id: "hr", name: "HR", permissions: ["members.manage", "reports.read"] },
        owner,
      );
      await give("hr-1", "hr", "owner-1");
      expect(await refusal(take("kim", "lead", "hr-1"))).toBe("accepted");
    });

    test("suspending, restoring and forgetting take what giving takes", async () => {
      const { access, owner, give } = await harness();
      const lead = { by: "lead-1" };
      await give("pay-1", "payroll", "owner-1");
      await give("sam", "lead", "owner-1");
      for (const by of ["sam-unknown", "lead-1"])
        expect(await refusal(access.suspend("pay-1", { by }))).toBe("forbidden");
      await access.suspend("pay-1", owner);
      expect(await refusal(access.restore("pay-1", lead))).toBe("forbidden");
      expect(await refusal(access.forget("pay-1", lead))).toBe("forbidden");
      expect(await refusal(access.suspend("sam", lead))).toBe("accepted");
    });

    test("a person who is forgotten holds nothing and no longer counts as an owner", async () => {
      const { access, owner, give, take } = await harness();
      expect(await refusal(access.forget("owner-1", owner))).toBe("last_owner");
      await give("owner-2", OWNER_ROLE_ID, "owner-1");
      const before = (await access.of("owner-2")).version;
      const { affected } = await access.forget("owner-2", owner);
      expect((await access.of("owner-2")).grants).toEqual([]);
      // Never an older number: a screen that already saw a newer one would ignore what comes next.
      expect(affected).toEqual([{ subjectId: "owner-2", version: before + 1 }]);
      expect(await refusal(take("owner-1", OWNER_ROLE_ID, "owner-1"))).toBe("last_owner");
    });

    test("a role given in a kind of scope the code dropped can still be taken back", async () => {
      const { access, store, take } = await harness();
      const left = { subjectId: "lead-1", roleId: "payroll", scope: { kind: "planet", id: "1" } };
      await store.exclusive((writer) => writer.addAssignment(left));
      expect(await refusal(take("lead-1", "payroll", "owner-1", left.scope))).toBe("accepted");
      expect(await access.assignments({ roleId: "payroll" })).toEqual([]);
    });

    test("an id that is missing or cannot be stored is a mistake in the code, not everybody", async () => {
      const { access, give, take } = await harness();
      for (const id of [undefined, "", "a\u0000", "a\ud800"] as string[]) {
        await expect(give(id, "lead", "owner-1")).rejects.toThrow(TypeError);
        await expect(take("lead-1", id, "owner-1")).rejects.toThrow(TypeError);
        await expect(give("sam", "lead", id)).rejects.toThrow(TypeError);
        await expect(access.of(id)).rejects.toThrow(TypeError);
      }
    });

    test("a suspended person may do nothing, and gets the same roles back", async () => {
      const { access, owner, give } = await harness();
      const { affected } = await access.suspend("lead-1", owner);
      expect(affected).toHaveLength(1);
      expect((await access.of("lead-1")).grants).toEqual([]);
      expect(await refusal(give("sam", "lead", "lead-1"))).toBe("forbidden");
      await access.restore("lead-1", owner);
      expect((await access.of("lead-1")).can("reports.read")).toBe(true);
    });

    test("only an owner suspends or restores an owner", async () => {
      const { access, owner, give } = await harness();
      await give("owner-2", OWNER_ROLE_ID, "owner-1");
      expect(await refusal(access.suspend("owner-2", { by: "lead-1" }))).toBe("forbidden");
      await access.suspend("owner-2", owner);
      expect(await refusal(access.restore("owner-2", { by: "lead-1" }))).toBe("forbidden");
    });

    test("giving twice and taking what is not held change nothing", async () => {
      const { access, give, take } = await harness();
      await give("sam", "payroll", "owner-1", everywhere);
      const lines = (await access.history()).length;
      expect(await give("sam", "payroll", "owner-1")).toEqual({ affected: [] });
      expect(await take("sam", "lead", "owner-1")).toEqual({ affected: [] });
      expect(await access.history()).toHaveLength(lines);
    });

    test("a role somebody holds is not deleted", async () => {
      const { access, owner, give, take } = await harness();
      await give("sam", "payroll", "owner-1");
      expect(await refusal(access.deleteRole("payroll", owner))).toBe("role_in_use");
      await take("sam", "payroll", "owner-1");
      await access.deleteRole("payroll", owner);
      expect((await access.roles()).map(({ id }) => id)).not.toContain("payroll");
    });

    test("the id of a deleted role is not used again: screens already know it as gone", async () => {
      const { access, owner } = await harness();
      const create = () =>
        refusal(access.createRole({ id: "temp", name: "Temp", permissions: [] }, owner));
      expect(await create()).toBe("accepted");
      await access.deleteRole("temp", owner);
      expect(await create()).toBe("role_exists");
      expect(await refusal(access.createRole({ name: "Temp", permissions: [] }, owner))).toBe(
        "accepted",
      );
    });

    test('with `subjectIds: "uuid"`, the same person written another way is refused instead of being somebody else', async () => {
      const { store } = await setup();
      const access = createAccess(policy, {
        store,
        manageRoles: "roles.manage",
        manageMembers: "members.manage",
        subjectIds: "uuid",
      });
      const id = "0b5c1a52-7a0e-4a53-9d59-0f1f6f3f9a10";
      const system = { by: SYSTEM } as const;
      await access.assign({ subjectId: id, roleId: OWNER_ROLE_ID }, system);
      const other = id.toUpperCase();
      const attempts = [
        () => access.of(other),
        () => access.assignments({ subjectId: other }),
        () => access.suspend(other, { by: id }),
        () => access.forget(other, { by: id }),
        () => access.assign({ subjectId: other, roleId: OWNER_ROLE_ID }, { by: id }),
        () => access.unassign({ subjectId: other, roleId: OWNER_ROLE_ID }, { by: id }),
        () => access.suspend(id, { by: other }),
      ];
      for (const attempt of attempts) await expect(attempt()).rejects.toThrow("UUID");
      expect(await refusal(access.suspend(id, system))).toBe("last_owner");
    });

    test("two people turning on different permissions of one role at once keep both", async () => {
      const { access, owner } = await harness();
      await access.updateRole("payroll", { permissions: ["salaries.read"] }, owner);
      await Promise.all([
        access.updateRole("payroll", { add: ["reports.read"] }, owner),
        access.updateRole("payroll", { add: ["roles.manage"], remove: ["salaries.read"] }, owner),
      ]);
      const payroll = (await access.roles()).find(({ id }) => id === "payroll");
      expect(new Set(payroll?.permissions)).toEqual(new Set(["reports.read", "roles.manage"]));
      // What is already so changes nothing, and nobody adds what they do not hold.
      const again = await access.updateRole("payroll", { add: ["reports.read"] }, owner);
      expect(again).toMatchObject({ affected: [], role: { version: payroll?.version } });
      await access.createRole(
        { id: "editor", name: "Editor", permissions: ["roles.manage"] },
        owner,
      );
      await access.assign({ subjectId: "ed", roleId: "editor" }, owner);
      const add = { add: ["salaries.read" as const] };
      expect(await refusal(access.updateRole("payroll", add, { by: "ed" }))).toBe("forbidden");
    });

    test("names are unique whatever the case, and unknown things are refused", async () => {
      const { access, owner, give } = await harness();
      const create = (name: string, permissions: any = []) =>
        refusal(access.createRole({ name, permissions }, owner));
      expect(await create(" lead ")).toBe("role_name_taken");
      expect(await create("  ")).toBe("invalid_role_name");
      expect(await create("New", ["reports.burn"])).toBe("unknown_permission");
      expect(await refusal(give("sam", "ghost", "owner-1"))).toBe("unknown_role");
      const planet = { kind: "planet", id: "1" };
      expect(await refusal(give("sam", "lead", "owner-1", planet))).toBe("unknown_scope");
    });

    test("a permission the code no longer declares does nothing and is reported", async () => {
      const { access, store, owner, give } = await harness();
      await give("sam", "payroll", "owner-1");
      const older = { id: "payroll", name: "Payroll", version: 2 };
      await store.exclusive((writer) =>
        writer.putRole({ ...older, permissions: ["salaries.read", "ledger.burn"] }),
      );
      expect((await access.of("sam")).grants).toEqual([
        { permissions: ["salaries.read"], scope: null },
      ]);
      expect(await access.undeclared()).toEqual([
        { roleId: "payroll", permissions: ["ledger.burn"] },
      ]);
      // A screen sends back what it shows, which does not include it: it must not be lost without a trace.
      await access.updateRole("payroll", { name: "Pay", permissions: [] }, owner);
      expect(await access.undeclared()).toHaveLength(1);
      expect(await refusal(access.dropUndeclared({ by: "lead-1" }))).toBe("forbidden");
      await access.dropUndeclared(owner);
      expect(await access.undeclared()).toEqual([]);
      expect((await access.history(1))[0]?.removed).toEqual(["ledger.burn"]);
    });

    test("the history says who changed what, newest first", async () => {
      const { access, owner, give } = await harness();
      await give("sam", "lead", "owner-1", team("a"));
      await access.updateRole("payroll", { permissions: ["reports.read"] }, owner);
      const [edited, given] = await access.history(2);
      expect(edited).toMatchObject({
        actorId: "owner-1",
        action: "role.updated",
        roleId: "payroll",
        added: ["reports.read"],
        removed: ["salaries.read"],
      });
      expect(given).toMatchObject({
        actorId: "owner-1",
        action: "role.assigned",
        subjectId: "sam",
        scope: { kind: "team", id: "a" },
      });
      expect((await access.history()).at(-1)?.actorId).toBeNull();
    });
  });
}

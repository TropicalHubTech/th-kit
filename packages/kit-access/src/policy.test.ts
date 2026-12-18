import { describe, expect, test } from "bun:test";
import { AccessDeclarationError } from "./errors.ts";
import { defineAccess, type PermissionOf } from "./policy.ts";

const policy = defineAccess({
  scopes: ["client", "project"],
  permissions: {
    "tasks.edit": { scopes: ["client", "project"] },
    "margins.read": { scopes: ["client"] },
    "people.manage": {},
  },
});

describe("deciding", () => {
  const access = policy.access([
    { permissions: ["tasks.edit"], scope: { kind: "client", id: "c1" } },
    { permissions: ["tasks.edit"], scope: { kind: "project", id: "p9" } },
  ]);

  test("any level of where the thing sits is enough, and an id never matches another kind", () => {
    expect(access.can("tasks.edit", { client: "c1", project: "p1" })).toBe(true);
    expect(access.can("tasks.edit", { client: "c2", project: "p9" })).toBe(true);
    expect(access.can("tasks.edit", { client: "p9", project: "c1" })).toBe(false);
  });

  test("forgetting to say where is a refusal", () => {
    expect(access.can("tasks.edit")).toBe(false);
    expect(access.can("tasks.edit", {})).toBe(false);
    expect(access.canSomewhere("tasks.edit")).toBe(true);
    expect(access.canSomewhere("margins.read")).toBe(false);
  });

  test("the reach is what a list may show", () => {
    expect(access.reach("tasks.edit", "client")).toEqual({ everywhere: false, ids: ["c1"] });
    expect(access.reach("margins.read", "client")).toEqual({ everywhere: false, ids: [] });
    const all = policy.access([{ permissions: ["tasks.edit"], scope: null }]);
    expect(all.reach("tasks.edit", "client")).toEqual({ everywhere: true });
  });

  test("the owner may do everything, and a limited owner is nobody", () => {
    const owner = policy.access([{ permissions: "all", scope: null }]);
    expect(policy.permissions.every((permission) => owner.can(permission))).toBe(true);
    const limited = policy.access([{ permissions: "all", scope: { kind: "client", id: "c1" } }]);
    expect(limited.isOwner).toBe(false);
    expect(limited.can("tasks.edit", { client: "c1" })).toBe(false);
  });

  test("the browser decides the same from what crossed the wire", () => {
    const sent = policy.access(JSON.parse(JSON.stringify(access.grants)));
    expect(sent.can("tasks.edit", { client: "c1" })).toBe(true);
    expect(sent.can("tasks.edit", { client: "c2" })).toBe(false);
  });

  test("a permission that is not declared is a mistake in the code, even for the owner", () => {
    const owner = policy.access([{ permissions: "all", scope: null }]);
    expect(() => owner.can("tasks.burn" as "tasks.edit")).toThrow("not a declared permission");
    // @ts-expect-error a misspelled permission does not compile
    expect(() => owner.can("task.edit")).toThrow(TypeError);
  });
});

test("roles fixed in the code need no store", () => {
  const fixed = defineAccess({
    permissions: { "documents.review": {}, "cases.close": {}, "audit.read": {} },
  });
  const ROLES = {
    analyst: ["documents.review", "cases.close"],
    auditor: ["audit.read"],
  } satisfies Record<string, PermissionOf<typeof fixed>[]>;
  const accessFor = (roles: (keyof typeof ROLES)[]) =>
    fixed.access(roles.map((role) => ({ permissions: ROLES[role], scope: null })));
  expect(accessFor(["analyst"]).can("audit.read")).toBe(false);
  expect(accessFor(["analyst", "auditor"]).can("audit.read")).toBe(true);
  expect(accessFor([]).can("documents.review")).toBe(false);
});

test("a wrong declaration stops the boot and says what to change", () => {
  const declare = (declaration: unknown) => () => defineAccess(declaration as never);
  expect(declare({ permissions: {} })).toThrow(AccessDeclarationError);
  expect(declare({ permissions: { all: {} } })).toThrow("a thing and an action");
  expect(declare({ permissions: { "a.read": { scopes: ["team"] } } })).toThrow("not in scopes");
});

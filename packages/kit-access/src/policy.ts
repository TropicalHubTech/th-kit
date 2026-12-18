// What may be done, declared in code, and the one function that decides whether a person may do it. No I/O and no server code: the
// server and the browser run the same thing. In the browser it only hides what would be refused: the server always checks again.
import { AccessDeclarationError } from "./errors.ts";

/** One place a role may be limited to: `{ kind: "project", id: "42" }`. */
export interface Scope<Kind extends string = string> {
  kind: Kind;
  id: string;
}

/** Permissions a person holds, everywhere (`scope: null`) or inside one scope. `"all"` is the owner: every permission, future ones too. */
export interface Grant {
  permissions: "all" | readonly string[];
  scope: Scope | null;
}

export interface PermissionDeclaration<Kind extends string = string> {
  /** Kinds of scope this permission may be limited to. Absent: it only counts when held everywhere. */
  scopes?: readonly Kind[];
}

/**
 * Where the thing being acted on sits, every level your application knows: `{ client: "7", project: "42" }`. One matching level is
 * enough. The kit knows no hierarchy: leave a level out and whoever holds the permission only there is refused.
 */
export type Within<Kind extends string = string> = { readonly [K in Kind]?: string };

/** What a list may show: everything, or only what sits in these ids. */
export type Reach = { everywhere: true } | { everywhere: false; ids: string[] };

/** What one person may do. Build it with `policy.access(grants)`. */
export interface Access<Permission extends string = string, Kind extends string = string> {
  /** May they do it to this? Without `within`, only a permission held everywhere counts. */
  can(permission: Permission, within?: Within<Kind>): boolean;
  /** May they do it at least somewhere? For a menu entry, never to allow an action. */
  canSomewhere(permission: Permission): boolean;
  /** Where they may do it, for the `WHERE` of a list. Ask once per kind the list can be filtered by. */
  reach(permission: Permission, kind: Kind): Reach;
  isOwner: boolean;
  /** Serializable: hand it to the browser and call `policy.access` there. */
  grants: readonly Grant[];
}

export interface Policy<Permission extends string = string, Kind extends string = string> {
  permissions: readonly Permission[];
  scopes: readonly Kind[];
  isPermission(value: string): value is Permission;
  isScope(value: string): value is Kind;
  /** The permissions of the list that count in this place: limited to a scope, the ones not declared for its kind do nothing. */
  effective(permissions: readonly string[], scope: Scope | null): Permission[];
  access(grants: readonly Grant[]): Access<Permission, Kind>;
}

export type PermissionOf<P> = P extends Policy<infer Permission, any> ? Permission : never;
export type ScopeKindOf<P> = P extends Policy<any, infer Kind> ? Kind : never;

const PERMISSION = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/;
const KIND = /^[a-z][a-z0-9_]*$/;

function fail(message: string): never {
  throw new AccessDeclarationError(`defineAccess: ${message}`);
}

/**
 * Declares every permission of the application. A misspelled one in `can` does not compile. Removing one from the code turns it off:
 * roles that still list it just lose it.
 */
export function defineAccess<
  const Kind extends string = never,
  const Permissions extends Record<string, PermissionDeclaration<NoInfer<Kind>>> = Record<
    never,
    never
  >,
>(declaration: {
  scopes?: readonly Kind[];
  permissions: Permissions;
}): Policy<Extract<keyof Permissions, string>, Kind> {
  type Permission = Extract<keyof Permissions, string>;
  const scopes = [...(declaration.scopes ?? [])];
  for (const kind of scopes)
    if (!KIND.test(kind)) fail(`scope "${kind}" must be lower case, like "project".`);
  if (new Set(scopes).size !== scopes.length) fail("a scope is declared twice.");

  const scopesOf = new Map<string, ReadonlySet<string>>();
  for (const [name, { scopes: allowed = [] }] of Object.entries<PermissionDeclaration>(
    declaration.permissions,
  )) {
    if (!PERMISSION.test(name))
      fail(`permission "${name}" must name a thing and an action, like "invoices.read".`);
    for (const kind of allowed)
      if (!(scopes as string[]).includes(kind))
        fail(
          `permission "${name}" is limited by "${kind}", which is not in scopes (${scopes.join(", ") || "none declared"}).`,
        );
    scopesOf.set(name, new Set(allowed));
  }
  if (scopesOf.size === 0) fail("declare at least one permission.");

  const isPermission = (value: string): value is Permission => scopesOf.has(value);
  const counts = (permission: string, scope: Scope | null) =>
    scope ? scopesOf.get(permission)?.has(scope.kind) === true : scopesOf.has(permission);
  const effective = (permissions: readonly string[], scope: Scope | null) =>
    [...new Set(permissions)].filter((name): name is Permission => counts(name, scope));

  return {
    permissions: [...scopesOf.keys()] as Permission[],
    scopes,
    isPermission,
    isScope: (value): value is Kind => (scopes as string[]).includes(value),
    effective,
    access(given) {
      // The owner is never limited to a place, and what does not count where it was given is dropped here, once.
      const grants = given.flatMap((grant): Grant[] => {
        if (grant.permissions === "all") return grant.scope ? [] : [grant];
        const permissions = effective(grant.permissions, grant.scope);
        return permissions.length > 0 ? [{ permissions, scope: grant.scope }] : [];
      });
      const holding = (permission: Permission) => {
        if (!isPermission(permission))
          throw new TypeError(`"${permission}" is not a declared permission`);
        return grants.filter(
          ({ permissions }) => permissions === "all" || permissions.includes(permission),
        );
      };
      return {
        grants,
        isOwner: grants.some(({ permissions }) => permissions === "all"),
        can: (permission, within) =>
          holding(permission).some(
            ({ scope }) =>
              scope === null ||
              (within !== undefined &&
                Object.hasOwn(within, scope.kind) &&
                within[scope.kind as Kind] === scope.id),
          ),
        canSomewhere: (permission) => holding(permission).length > 0,
        reach(permission, kind) {
          const held = holding(permission);
          if (held.some(({ scope }) => scope === null)) return { everywhere: true };
          const ids = held.flatMap(({ scope }) => (scope?.kind === kind ? [scope.id] : []));
          return { everywhere: false, ids: [...new Set(ids)] };
        },
      };
    },
  };
}

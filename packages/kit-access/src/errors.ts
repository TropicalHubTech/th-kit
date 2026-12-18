/** A declaration is wrong. Thrown at boot, with the fix in the message. */
export class AccessDeclarationError extends Error {
  override name = "AccessDeclarationError";
}

export type AccessErrorCode =
  /** The actor may not manage this, or would give or take something they do not hold. */
  | "forbidden"
  | "unknown_role"
  /** The id belongs to a role, or belonged to one that was deleted. */
  | "role_exists"
  | "invalid_role_name"
  | "role_name_taken"
  /** Somebody still holds the role. */
  | "role_in_use"
  /** The owner role cannot be renamed, edited or deleted. */
  | "owner_is_fixed"
  /** The owner role is held everywhere or not at all. */
  | "owner_is_everywhere"
  /** It would leave nobody active with the owner role. */
  | "last_owner"
  | "unknown_permission"
  | "unknown_scope";

/** A change was refused and nothing was written. Choose the screen text from `code`. */
export class AccessError extends Error {
  override name = "AccessError";
  constructor(readonly code: AccessErrorCode) {
    super(code);
  }
}

/** Marks the stand-ins of `memory.ts`, so that `defineAuth` can tell them from the real thing. */
export const FAKE: unique symbol = Symbol.for("@tropicalhub/kit-auth/fake");

export const isFake = (value: unknown): boolean =>
  (typeof value === "function" || typeof value === "object") && value !== null && FAKE in value;

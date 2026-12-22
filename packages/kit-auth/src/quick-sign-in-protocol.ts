// What the quick sign-in says to the browser. Bundled there: no server module here.

/** Under the mount point of the auth routes. */
export const QUICK_SIGN_IN_PATH = "/quick-sign-in";

/** Somebody who may be chosen. Add what your screen shows (a role, a picture). */
export interface QuickSignInPerson {
  id: string;
  name: string;
  email: string;
}

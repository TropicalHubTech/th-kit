// What the server and the browser agree on: error codes, answer shapes and route paths. This file is bundled into the browser, so
// it must never import a server module (no Bun, no node:*).

/** Why a request was refused. Stable: a UI maps these to its own words. */
export type AuthErrorCode =
  | "invalid_request"
  | "invalid_email"
  | "invalid_code"
  | "invalid_credentials"
  | "weak_password"
  | "code_required"
  | "rate_limited"
  | "unauthenticated"
  | "origin_not_allowed"
  | "method_disabled"
  | "unavailable";

/** The field of the form the refusal belongs to, when there is one. */
export type AuthField = "email" | "code" | "password" | "currentPassword" | "newPassword";

/** HTTP status and default (English) message of each code. Never carries anything technical. */
export const AUTH_ERRORS: Record<AuthErrorCode, { status: number; message: string }> = {
  invalid_request: { status: 400, message: "The request could not be read." },
  invalid_email: { status: 400, message: "Enter a valid e-mail address." },
  invalid_code: { status: 401, message: "That code is wrong or expired. Ask for a new one." },
  invalid_credentials: { status: 401, message: "E-mail or password not accepted." },
  weak_password: { status: 400, message: "Choose a longer, harder to guess password." },
  code_required: {
    status: 403,
    message: "Confirm with a code first: ask for a password reset code to set your password.",
  },
  rate_limited: { status: 429, message: "Too many tries. Wait a while and try again." },
  unauthenticated: { status: 401, message: "Sign in to continue." },
  origin_not_allowed: {
    status: 403,
    message: "This request did not come from the application. Reload the page and try again.",
  },
  method_disabled: { status: 404, message: "This way of signing in is not available." },
  unavailable: { status: 500, message: "Something went wrong on our side. Try again shortly." },
};

/** What a one-time code unlocks. A code of one purpose is never accepted for the other. */
/**
 * The one form an address takes here: trimmed, Unicode NFC, lower case. An account is only the one asked for when its
 * address has this exact form, so a directory that also ignores accents (or anything else) never answers for a variant.
 * Store addresses this way, or match them this way.
 */
export const normalizeEmail = (email: string): string =>
  email.trim().normalize("NFC").toLowerCase();

export type CodePurpose = "sign-in" | "password-reset";

export interface AccountView {
  id: string;
  email: string;
}

export interface SessionView {
  account: AccountView;
  /** ISO time after which the session ends however busy it is. */
  expiresAt: string;
}

export interface MethodsView {
  code: boolean;
  password: boolean;
}

export interface CodeRequestView {
  expiresInSeconds: number;
}

export interface ErrorView {
  code: AuthErrorCode;
  message: string;
  field?: AuthField;
  retryAfterSeconds?: number;
}

export interface ErrorBody {
  error: ErrorView;
}

/** Paths under the mount point (`/auth` by default), shared by the route adapter and the client. */
export const AUTH_PATHS = {
  methods: "/methods",
  session: "/session",
  requestCode: "/code",
  verifyCode: "/code/verify",
  signInWithPassword: "/password",
  setPassword: "/password/set",
  requestPasswordReset: "/password/reset/code",
  resetPassword: "/password/reset",
  signOut: "/sign-out",
  signOutEverywhere: "/sign-out-all",
} as const;

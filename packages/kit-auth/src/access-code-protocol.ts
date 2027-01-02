// What the access code says to the browser. Bundled there: no server module here.
import { AUTH_ERRORS } from "./protocol.ts";

/** Where the code is sent, unless the server declared another `path`. */
export const ACCESS_CODE_PATH = "/auth/access-code";

/** The page of the application that asks for the code, unless the server declared another `page`. */
export const ACCESS_CODE_PAGE = "/access-code";

/** Why a request was refused. Stable: a UI maps these to its own words. */
export type AccessCodeErrorCode =
  | "access_code_required"
  | "wrong_access_code"
  | "invalid_request"
  | "rate_limited"
  | "origin_not_allowed"
  | "unavailable";

/** HTTP status and default (English) message of each code. */
export const ACCESS_CODE_ERRORS: Record<AccessCodeErrorCode, { status: number; message: string }> =
  {
    access_code_required: { status: 401, message: "Enter the access code to continue." },
    wrong_access_code: { status: 401, message: "That is not the access code." },
    invalid_request: AUTH_ERRORS.invalid_request,
    rate_limited: AUTH_ERRORS.rate_limited,
    origin_not_allowed: AUTH_ERRORS.origin_not_allowed,
    unavailable: AUTH_ERRORS.unavailable,
  };

export interface AccessCodeError {
  code: AccessCodeErrorCode;
  message: string;
  retryAfterSeconds?: number;
}

export interface AccessCodeErrorBody {
  error: AccessCodeError;
}

const ONE_PATH = /^\/(?!\/)[\x21-\x5b\x5d-\x7e]{0,1999}$/;
const ANY_ORIGIN = "http://origin.invalid";

/**
 * Where to go after the code: `value` when it is a path of this same origin, `/` for anything else (another host, `//host`, a
 * backslash, dot segments that end up as one of these, the code page itself). Safe for a `next` anybody may have written.
 */
export function safeReturnPath(
  value: string | null | undefined,
  page: string = ACCESS_CODE_PAGE,
): string {
  if (typeof value !== "string" || !ONE_PATH.test(value)) return "/";
  const { origin, pathname, search, hash } = new URL(value, ANY_ORIGIN);
  const leaves = origin !== ANY_ORIGIN || pathname.startsWith("//");
  if (leaves || pathname === page || pathname === `${page}/`) return "/";
  return `${pathname}${search}${hash}`;
}

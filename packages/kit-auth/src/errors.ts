import { AUTH_ERRORS, type AuthErrorCode, type AuthField, type ErrorView } from "./protocol.ts";

/** A rule of signing in that was not met. `code` is stable and `message` is safe to show: it never says why in technical terms. */
export class AuthError extends Error {
  readonly code: AuthErrorCode;
  readonly field: AuthField | undefined;
  readonly retryAfterSeconds: number | undefined;

  constructor(
    code: AuthErrorCode,
    details: { field?: AuthField; retryAfterSeconds?: number } = {},
  ) {
    super(AUTH_ERRORS[code].message);
    this.name = "AuthError";
    this.code = code;
    this.field = details.field;
    this.retryAfterSeconds = details.retryAfterSeconds;
  }

  toView(): ErrorView {
    return {
      code: this.code,
      message: this.message,
      ...(this.field ? { field: this.field } : {}),
      ...(this.retryAfterSeconds !== undefined
        ? { retryAfterSeconds: this.retryAfterSeconds }
        : {}),
    };
  }
}

/** A wrong declaration, found at boot. The message says what to change. */
export class AuthDeclarationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AuthDeclarationError";
  }
}

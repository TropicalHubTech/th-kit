/**
 * Why a sign-in was refused.
 * - `not_requested`: the provider sent somebody who did not start here (its own application tile). Start a sign-in.
 * - `request_expired`: too late, already used, or another browser started it. Start again.
 * - `denied`: the provider itself said no (the person may lack access to the application there).
 * - `invalid_response`: the answer cannot be trusted. `cause` says why, for your log only.
 * - `email_missing`: no e-mail came where the declaration says it is.
 * - `email_not_allowed`: the e-mail is of a domain this provider may not answer for.
 * - `too_many`: your `allow` refused the network for now. Wait and try again.
 * - `no_account`: thrown by your `signIn` when the person may not come in.
 */
export type SamlErrorCode =
  | "not_requested"
  | "request_expired"
  | "denied"
  | "invalid_response"
  | "email_missing"
  | "email_not_allowed"
  | "too_many"
  | "no_account";

/** A sign-in that was refused. Show your own words per `code`; the message and `cause` are for the log. */
export class SamlError extends Error {
  readonly code: SamlErrorCode;

  constructor(code: SamlErrorCode, options?: { cause?: unknown }) {
    super(`SAML sign-in refused: ${code}`, options);
    this.name = "SamlError";
    this.code = code;
  }
}

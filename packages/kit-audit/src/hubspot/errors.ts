/** Error of the audit transport: a stable `code` and, when there is one, an HTTP `status`. */
export type AuditError = Error & {
  /** Stable machine-readable code, e.g. `AUDIT_INVALID_REQUEST`. */
  code: string;
  /** HTTP status the host route should answer with, when the error has one. */
  status?: number;
  /** Status HubSpot answered, so the sender can decide to repeat or give up. */
  upstreamStatus?: number | undefined;
};

/**
 * Builds an `AuditError` with a stable `code` and an optional HTTP `status`.
 *
 * @param code stable machine-readable code, also the default message
 * @param status HTTP status to answer with, when there is one
 * @param message text of the error; never put request bodies here
 * @param extra extra fields, such as the `upstreamStatus` HubSpot answered
 */
export function createAuditError(
  code: string,
  status?: number,
  message?: string,
  extra: { upstreamStatus?: number | undefined } = {},
): AuditError {
  const error: AuditError = Object.assign(new Error(message ?? code), {
    code,
    ...(status === undefined ? {} : { status }),
    ...extra,
  });
  return error;
}

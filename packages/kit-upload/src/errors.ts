import type { UploadErrorCode } from "./protocol.ts";

const STATUS = new Map<string, number>(
  Object.entries({
    unauthenticated: 401,
    invalid_request: 400,
    unknown_kind: 400,
    invalid_input: 422,
    invalid_name: 422,
    empty_file: 422,
    file_too_large: 413,
    type_not_allowed: 415,
    too_many_uploads: 429,
    not_found: 404,
    offset_mismatch: 409,
    // The number the checksum extension of tus gives it.
    checksum_mismatch: 460,
    busy: 423,
    unavailable: 503,
  } satisfies Record<UploadErrorCode, number>),
);

/**
 * A refusal, with a stable code. Throw one from `authorize`, `parseInput` or `onComplete` to refuse with a code of your own:
 * `throw new UploadError("task_archived", { status: 409 })`. Any other error is taken as a failure, and the sender tries again.
 */
export class UploadError extends Error {
  override name = "UploadError";
  readonly status: number;
  /** Goes to the browser next to the code. Never put what the person typed here. */
  readonly details: Record<string, unknown>;
  constructor(
    readonly code: UploadErrorCode | (string & {}),
    options: { status?: number; details?: Record<string, unknown> } = {},
  ) {
    super(code);
    this.status = options.status ?? STATUS.get(code) ?? 422;
    this.details = options.details ?? {};
  }
}

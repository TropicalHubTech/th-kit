export type RagErrorCode =
  | "configuration"
  | "invalid_input"
  | "auth"
  | "timeout"
  | "unavailable"
  | "invalid_response"
  | "dimension_mismatch";

export class RagError extends Error {
  readonly code: RagErrorCode;
  readonly status?: number;
  constructor(
    code: RagErrorCode,
    message: string,
    options: { cause?: unknown; status?: number } = {},
  ) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = "RagError";
    this.code = code;
    if (options.status !== undefined) this.status = options.status;
  }
}

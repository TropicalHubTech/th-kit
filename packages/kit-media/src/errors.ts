export type MediaErrorCode =
  | "configuration"
  | "invalid_input"
  | "auth"
  | "timeout"
  | "unavailable"
  | "invalid_response";

export class MediaError extends Error {
  readonly code: MediaErrorCode;
  readonly status?: number;
  constructor(
    code: MediaErrorCode,
    message: string,
    options: { cause?: unknown; status?: number } = {},
  ) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = "MediaError";
    this.code = code;
    if (options.status !== undefined) this.status = options.status;
  }
}

export type SlackErrorKind =
  /** The conversation, message, thread, user or file does not exist for this person (Slack answers the same for "hidden"). */
  | "not_found"
  /** Slack refuses this person the action (not a member, not allowed to edit, restricted). */
  | "forbidden"
  /** The token is invalid, revoked, expired or the account is inactive. The connection needs the person to connect again. */
  | "auth"
  /** The token lacks a scope. `missingScopes` and the hint say which. */
  | "missing_scope"
  | "validation"
  | "rate_limited"
  /** A write was sent and nothing proves whether it happened. Read before repeating it. */
  | "unknown_outcome"
  /** A read failed after its attempts (network, Slack 5xx). */
  | "unavailable"
  /** This client does not do that (a remote file, an Enterprise org install). Nothing was sent. */
  | "unsupported"
  /** The app is not distributed and the workspace is not the one it was created in. */
  | "not_distributed";

/** What got between the client and a usable answer. Fixed words, never an address. */
export type SlackFailure =
  /** The host name did not resolve. */
  | "dns"
  | "timeout"
  | "refused"
  /** The connection dropped before the answer was whole. */
  | "disconnected"
  | "tls"
  /** Any other failure of the network. */
  | "network"
  /** An answer came and it is not what was asked for (a web page instead of a file, a redirect to nowhere, a proxy page). */
  | "bad_answer";

export interface SlackErrorDetails {
  kind: SlackErrorKind;
  operation: string;
  hint: string;
  status?: number | null;
  /** The short Slack error code (`channel_not_found`), when it has the shape of one. Never Slack's free text. */
  code?: string | null;
  failure?: SlackFailure | null;
  retryAfterMs?: number | null;
  missingScopes?: readonly string[];
  isTooLarge?: boolean;
  /** The Slack file id of an upload whose last step is unconfirmed: look for it before uploading again. */
  fileId?: string;
  cause?: unknown;
}

/**
 * The one error of the client. It never carries a message text, a request parameter, a URL or a token: only the operation, the
 * kind, the HTTP status, the short Slack error code and what failed on the way (`failure`).
 */
export class SlackError extends Error {
  readonly kind: SlackErrorKind;
  readonly operation: string;
  readonly status: number | null;
  readonly code: string | null;
  /** Why there was no usable answer; `null` when Slack itself answered with an error. */
  readonly failure: SlackFailure | null;
  /** Repeating the same call is safe and may succeed. */
  readonly retryable: boolean;
  readonly retryAfterMs: number | null;
  readonly missingScopes: readonly string[];
  /** A file is larger than the `maxBytes` the caller allowed. */
  readonly isTooLarge: boolean;
  /** Set on the `unknown_outcome` of an upload: the file may exist under this id. */
  readonly fileId: string | null;
  constructor(input: SlackErrorDetails) {
    const facts = [input.status ? `HTTP ${input.status}` : null, input.code, input.failure].filter(
      Boolean,
    );
    const suffix = facts.length > 0 ? ` (${facts.join(", ")})` : "";
    // A network error of `fetch` can carry the URL (and with it a channel or a cursor): keep only what kind of failure it was.
    super(`slack ${input.operation}: ${input.kind}${suffix}: ${input.hint}`, {
      cause: input.cause instanceof Error ? input.cause.name : undefined,
    });
    this.name = "SlackError";
    this.kind = input.kind;
    this.operation = input.operation;
    this.status = input.status ?? null;
    this.code = input.code ?? null;
    this.failure = input.failure ?? null;
    this.retryable = input.kind === "rate_limited" || input.kind === "unavailable";
    this.retryAfterMs = input.retryAfterMs ?? null;
    this.missingScopes = input.missingScopes ?? [];
    this.isTooLarge = input.isTooLarge ?? false;
    this.fileId = input.fileId ?? null;
  }
}

/** A wrong declaration, found at boot. The message says what to change. */
export class SlackDeclarationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SlackDeclarationError";
  }
}

export function isSlackError(error: unknown, kind?: SlackErrorKind): error is SlackError {
  return error instanceof SlackError && (kind === undefined || error.kind === kind);
}

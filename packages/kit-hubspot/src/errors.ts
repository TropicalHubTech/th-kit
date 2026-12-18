export type HubspotErrorKind =
  | "not_found"
  | "validation"
  | "auth"
  | "rate_limited"
  /** A write was sent and no answer proves it happened or not. Read before repeating it. */
  | "unknown_outcome"
  /** This client does not do that (a legacy path, an endpoint the fake does not emulate). Nothing was sent. */
  | "unsupported"
  | "unavailable";

export interface HubspotErrorDetails {
  kind: HubspotErrorKind;
  operation: string;
  hint: string;
  status?: number | null;
  category?: string | null;
  policyName?: string | null;
  correlationId?: string | null;
  retryAfterMs?: number | null;
  details?: readonly string[];
  missingScopes?: readonly string[];
  isEndlessListing?: boolean;
  isTooLarge?: boolean;
  cause?: unknown;
  /** What the `token` function threw; kept out of everything printed or serialized. */
  tokenFailure?: unknown;
}

/**
 * The one error of the client. It never carries HubSpot's message or the request: both can echo personal data. `details` holds
 * property names and scopes only, and `correlationId` finds the call in HubSpot's logs.
 */
export class HubspotError extends Error {
  readonly kind: HubspotErrorKind;
  readonly operation: string;
  readonly status: number | null;
  readonly category: string | null;
  readonly policyName: string | null;
  readonly correlationId: string | null;
  /** Repeating the same call is safe and may succeed. */
  readonly retryable: boolean;
  readonly retryAfterMs: number | null;
  readonly details: readonly string[];
  /** The scopes a 403 says the token lacks; empty for any other error. */
  readonly missingScopes: readonly string[];
  /** A listing was given up: HubSpot repeated a page, or the pages passed the limit. */
  readonly isEndlessListing: boolean;
  /** A file is larger than the `maxBytes` the caller allowed, found by its size, its content-length or while reading it. */
  readonly isTooLarge: boolean;
  // Private, so no inspection, log or serialization of the error reaches it: it may name a secret.
  readonly #tokenFailure: unknown;
  constructor(input: HubspotErrorDetails) {
    const facts = [input.status ? `HTTP ${input.status}` : null, input.category].filter(Boolean);
    const suffix = facts.length > 0 ? ` (${facts.join(", ")})` : "";
    super(`hubspot ${input.operation}: ${input.kind}${suffix}: ${input.hint}`, {
      cause: input.cause,
    });
    this.name = "HubspotError";
    this.kind = input.kind;
    this.operation = input.operation;
    this.status = input.status ?? null;
    this.category = input.category ?? null;
    this.policyName = input.policyName ?? null;
    this.correlationId = input.correlationId ?? null;
    this.retryable = input.kind === "rate_limited" || input.kind === "unavailable";
    this.retryAfterMs = input.retryAfterMs ?? null;
    this.details = input.details ?? [];
    this.missingScopes = input.missingScopes ?? [];
    this.isEndlessListing = input.isEndlessListing ?? false;
    this.isTooLarge = input.isTooLarge ?? false;
    this.#tokenFailure = input.tokenFailure;
  }

  /**
   * What the `token` function threw, so a consumer can tell its own error (a secret never stored, say) from a failure of
   * HubSpot. Undefined for every other error. Never print it.
   */
  tokenFailure(): unknown {
    return this.#tokenFailure;
  }
}

/** A wrong declaration, found at boot. The message says what to change. */
export class HubspotDeclarationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "HubspotDeclarationError";
  }
}

export function isHubspotError(error: unknown, kind?: HubspotErrorKind): error is HubspotError {
  return error instanceof HubspotError && (kind === undefined || error.kind === kind);
}

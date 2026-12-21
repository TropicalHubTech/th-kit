/** The job can never succeed by trying again (bad data, a rejected address): it goes straight to the dead state. */
export class PermanentJobError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "PermanentJobError";
  }
}

/**
 * Try again, but not before this delay (a provider's Retry-After). Honoured only where the job declares more than one attempt. A delay
 * that is not a finite number waits the job's declared backoff instead.
 */
export class RetryLaterError extends Error {
  readonly delayMs: number;
  constructor(message: string, delayMs: number, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "RetryLaterError";
    this.delayMs = delayMs;
  }
}

/** A wrong declaration, found at boot. The message says what to change. */
export class QueueDeclarationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "QueueDeclarationError";
  }
}

/** `last_error` for a reason the queue itself records (lease expired, shutdown, no handler): same `Name: message` form as a thrown error. */
export function reasonText(reason: string): string {
  return safeErrorMessage(new Error(reason));
}

/** One line, bounded, no stack, no cause chain and no control characters (Postgres refuses a NUL in a text): safe for a `last_error` column and for logs. */
export function safeErrorMessage(error: unknown): string {
  const text = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  const line = (text.split("\n")[0] ?? "").slice(0, 500);
  return line.replace(/\p{Cc}/gu, " ").toWellFormed();
}

/**
 * Error boundary helper: wraps the `fallback` of Solid's `ErrorBoundary` so a
 * component that throws while rendering becomes an `error` line with the
 * component's name.
 *
 *   <ErrorBoundary fallback={auditedFallback('OrderForm', (err, reset) => <Oops onRetry={reset} />)}>
 *
 * The audit never changes what the boundary shows: the original fallback runs
 * as before, and a failure while recording is swallowed.
 */
import {
  clipAuditText,
  recordAudit,
  resolveTextSanitizer,
  type SanitizeTextOption,
} from "../core/index.ts";
import { browserPtBR, type BrowserLocale } from "../browser/index.ts";

/** Options of `auditComponentError` and `auditedFallback`. */
export type AuditedFallbackOptions = {
  /** Sentences used for the failure line. Default: pt-BR. */
  locale?: BrowserLocale;
  /** Redacts the error message before it is cut at 200 characters; `false` turns redaction off. Default: the built-in redaction. */
  sanitizeText?: SanitizeTextOption;
};

const MAX_MESSAGE_CHARACTERS = 200;

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error ?? "");
}

/** Records an `error` line with the failure of `component` and the (redacted, clipped) message; never throws. */
export function auditComponentError(
  component: string,
  error: unknown,
  options: AuditedFallbackOptions = {},
): void {
  try {
    const locale = options.locale ?? browserPtBR;
    const message = clipAuditText(
      messageOf(error),
      MAX_MESSAGE_CHARACTERS,
      resolveTextSanitizer(options.sanitizeText),
    );
    recordAudit("error", locale.componentFailed(component, message));
  } catch {
    // Auditing never bothers the boundary.
  }
}

/** Returns a fallback for Solid's `ErrorBoundary` that records the error, then runs `fallback` and returns what it returns. */
export function auditedFallback<T>(
  component: string,
  fallback: (error: unknown, reset: () => void) => T,
  options: AuditedFallbackOptions = {},
): (error: unknown, reset: () => void) => T {
  return (error, reset) => {
    auditComponentError(component, error, options);
    return fallback(error, reset);
  };
}

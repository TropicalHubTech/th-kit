/**
 * Helper for Next's `instrumentation.ts`: builds the server audit once and
 * hooks the outgoing `fetch` of the Node runtime. Kept out of the main entry
 * because it imports `@tropicalhub/kit-audit/node` (Node only): route handlers that run on the
 * edge import the main entry instead.
 */
import { createServerAudit, type ServerAudit, type ServerAuditOptions } from "../node/index.ts";

/** Options of `createAuditInstrumentation`: every `ServerAuditOptions` member plus the ones below. */
export type AuditInstrumentationOptions = ServerAuditOptions & {
  /** The value of `process.env.NEXT_RUNTIME`; injectable for tests. Default: read from `process.env.NEXT_RUNTIME`. */
  runtime?: string | undefined;
  /** Hook the outgoing `fetch` calls made inside a request. Default `true`. */
  captureOutgoingFetch?: boolean;
};

/** Result of `createAuditInstrumentation`. */
export type AuditInstrumentation = {
  /** The server audit, to pass to `withServerAudit` or to record lines from app code. */
  serverAudit: ServerAudit;
  /** Export as `register` from `instrumentation.ts`. Does nothing outside the Node runtime. */
  register: () => void;
};

/**
 * Creates the server audit once and returns the `register` function for Next's `instrumentation.ts`.
 *
 * @example
 * ```ts
 * // instrumentation.ts
 * const instrumentation = createAuditInstrumentation({
 *   version: '1.0.0',
 *   resolveTransport: () => myTransport
 * })
 * export const register = instrumentation.register
 * ```
 */
export function createAuditInstrumentation(
  options: AuditInstrumentationOptions,
): AuditInstrumentation {
  const { runtime, captureOutgoingFetch, ...serverOptions } = options;
  const serverAudit = createServerAudit(serverOptions);
  return {
    serverAudit,
    register() {
      try {
        const current = "runtime" in options ? runtime : process.env["NEXT_RUNTIME"];
        if (current !== undefined && current !== "nodejs") return;
        if (captureOutgoingFetch !== false) serverAudit.captureOutgoingFetch();
      } catch {
        // Auditing never stops the server from booting.
      }
    },
  };
}

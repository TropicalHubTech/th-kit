/**
 * Local debugging transport: prints each event and sends nothing anywhere.
 * Meant for development, to see what the audit would record (after redaction)
 * without a server.
 *
 *   transport: createConsoleTransport()
 */
import type { AuditTransport } from "./transport.ts";

/** Options of `createConsoleTransport`. */
export type ConsoleTransportOptions = {
  /** Where lines go. Default: `console.log` (a host without a console prints nothing). */
  log?: (line: string) => void;
  /** Text before every line. Default: `audit`. */
  prefix?: string;
};

function defaultLog(line: string): void {
  const host = globalThis as { console?: { log?: (line: string) => void } };
  host.console?.log?.(line);
}

/** `HH:MM:SS` (UTC) of an epoch in milliseconds. */
function clock(at: number): string {
  const date = new Date(at);
  return Number.isNaN(date.getTime()) ? "--:--:--" : date.toISOString().slice(11, 19);
}

/**
 * Creates a transport that prints each event to the console and sends nothing
 * anywhere; each event prints once even if its batch is resent. Prints the
 * already redacted text, so it never shows more than the destination would.
 *
 * @example
 * const recorder = createAuditRecorder({
 *   sessionId: 's1',
 *   openedAt: Date.now(),
 *   userId: () => 'u1',
 *   version: '1.0.0',
 *   transport: createConsoleTransport({ prefix: 'dev' })
 * })
 */
export function createConsoleTransport(options: ConsoleTransportOptions = {}): AuditTransport {
  const log = options.log ?? defaultLog;
  const prefix = options.prefix ?? "audit";
  /** Highest order number already printed per session: a resent batch prints nothing twice. */
  const printed = new Map<string, number>();
  return {
    send: async (batch) => {
      try {
        const last = printed.get(batch.sessionId) ?? 0;
        for (const event of batch.events) {
          if (event.n <= last) continue;
          log(
            `[${prefix} ${batch.sessionId} #${event.n} ${clock(event.at)} ${event.kind}] ${event.text}`,
          );
        }
        const highest = batch.events.reduce((max, event) => Math.max(max, event.n), last);
        printed.set(batch.sessionId, highest);
      } catch {
        // Debugging output never fails the audit.
      }
      return { ok: true };
    },
  };
}

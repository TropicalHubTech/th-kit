/** Writes each batch as one JSON line to a stream (stdout by default). Never throws. */
import type { AuditTransport } from "../core/index.ts";

/** The slice of a writable stream the stdout transport uses. */
export type LineWriter = {
  /** Writes text (one JSON line ending in `\n`); may throw. */
  write: (text: string) => unknown;
};

/** Options of `createStdoutTransport`. */
export type StdoutTransportOptions = {
  /** Where lines are written. Default: `process.stdout`. */
  stream?: LineWriter;
};

/**
 * Creates a transport that writes each batch as one JSON line to a stream
 * (`process.stdout` by default). It never throws: a failed write resolves as
 * `{ ok: false, retry: true }`. It prints the batch as given, nothing more.
 *
 * @example
 * const transport = createStdoutTransport()
 * await transport.send(batch)
 */
export function createStdoutTransport(options: StdoutTransportOptions = {}): AuditTransport {
  return {
    send(batch) {
      try {
        const stream = options.stream ?? process.stdout;
        stream.write(`${JSON.stringify(batch)}\n`);
        return Promise.resolve({ ok: true });
      } catch {
        return Promise.resolve({ ok: false, retry: true });
      }
    },
  };
}

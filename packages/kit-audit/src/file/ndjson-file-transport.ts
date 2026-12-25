/**
 * NDJSON file transport for Node: one batch per line, simple rotation by
 * size. The file system is injectable so tests (and other runtimes) need no
 * disk. It never throws: a failed write is reported as a retryable result.
 */
import { appendFile, mkdir, rename, rm, stat } from "node:fs/promises";
import { dirname } from "node:path";
import type { AuditBatch, AuditSendResult, AuditTransport } from "../core/index.ts";

/** The slice of `node:fs/promises` this transport uses. */
export type AuditFileSystem = {
  /** Appends UTF-8 text to a file, creating it when missing. */
  appendFile: (path: string, data: string) => Promise<void>;
  /** Creates a directory and its parents. */
  mkdir: (path: string, options: { recursive: true }) => Promise<unknown>;
  /** Renames a file, replacing the target. */
  rename: (from: string, to: string) => Promise<void>;
  /** Removes a file; no error when it does not exist. */
  rm: (path: string, options: { force: true }) => Promise<void>;
  /** File size in bytes; `0` when the file does not exist. */
  size: (path: string) => Promise<number>;
};

/** `AuditFileSystem` backed by `node:fs/promises`; the default of the file transport. */
export const nodeAuditFileSystem: AuditFileSystem = {
  appendFile: (path, data) => appendFile(path, data, "utf8"),
  mkdir: (path, options) => mkdir(path, options),
  rename,
  rm,
  size: async (path) => {
    try {
      return (await stat(path)).size;
    } catch {
      return 0;
    }
  },
};

/** Options of `createNdjsonFileTransport`. */
export type NdjsonFileTransportOptions = {
  /** Active file; rotated files get `.1`, `.2`, ... (`.1` is the newest). Required. */
  path: string;
  /** Rotate before a write that would pass this size. Default: 5 MiB (`DEFAULT_MAX_FILE_BYTES`). */
  maxBytes?: number;
  /** Rotated files kept besides the active one. Default: 3; `0` truncates instead. */
  maxFiles?: number;
  /** File system used for all I/O, injectable for tests and other runtimes. Default: `nodeAuditFileSystem`. */
  fs?: AuditFileSystem;
};

/** Default size, in bytes, at which the file rotates: 5 MiB. */
export const DEFAULT_MAX_FILE_BYTES = 5 * 1024 * 1024;
/** Default number of rotated files kept besides the active one. */
export const DEFAULT_MAX_ROTATED_FILES = 3;

/**
 * Creates a transport that appends each batch as one JSON line to a file,
 * rotating by size. Writes are serialized and it never throws: a failed write
 * resolves as `{ ok: false, retry: true }`. The line holds the batch as given
 * (so only what the host app put in it), never request bodies of its own.
 *
 * @example
 * const transport = createNdjsonFileTransport({
 *   path: './logs/audit.ndjson',
 *   maxBytes: 1024 * 1024,
 *   maxFiles: 2
 * })
 * await transport.send(batch)
 */
export function createNdjsonFileTransport(options: NdjsonFileTransportOptions): AuditTransport {
  const fs = options.fs ?? nodeAuditFileSystem;
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_FILE_BYTES;
  const maxFiles = options.maxFiles ?? DEFAULT_MAX_ROTATED_FILES;
  const { path } = options;
  let ready = false;
  // Writes are chained so lines never interleave and rotation never races.
  let queue: Promise<unknown> = Promise.resolve();

  async function rotate(): Promise<void> {
    if (maxFiles <= 0) {
      await fs.rm(path, { force: true });
      return;
    }
    await fs.rm(`${path}.${maxFiles}`, { force: true });
    for (let index = maxFiles - 1; index >= 1; index -= 1) {
      if ((await fs.size(`${path}.${index}`)) > 0) {
        await fs.rename(`${path}.${index}`, `${path}.${index + 1}`);
      }
    }
    await fs.rename(path, `${path}.1`);
  }

  async function write(batch: AuditBatch): Promise<AuditSendResult> {
    try {
      if (!ready) {
        await fs.mkdir(dirname(path), { recursive: true });
        ready = true;
      }
      const line = `${JSON.stringify(batch)}\n`;
      const current = await fs.size(path);
      if (current > 0 && current + Buffer.byteLength(line) > maxBytes) await rotate();
      await fs.appendFile(path, line);
      return { ok: true };
    } catch {
      return { ok: false, retry: true };
    }
  }

  return {
    send(batch) {
      const result = queue.then(() => write(batch));
      queue = result;
      return result;
    },
  };
}

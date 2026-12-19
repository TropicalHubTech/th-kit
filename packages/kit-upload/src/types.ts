/** A file on its way, as the stores know it. */
export interface UploadRecord {
  id: string;
  kind: string;
  /** Who started it: nobody else can touch it. */
  ownerId: string;
  /** Where its bytes are in the file store. Another id, so that the one the browser knows opens nothing by itself. */
  fileId: string;
  name: string;
  /** What `parseInput` answered. Kept as JSON. */
  input: unknown;
  size: number;
  offset: number;
  /** What the file store needs to continue, from `begin`. */
  handle: string | null;
  /** The bytes go from the browser straight to the storage. */
  isDirect: boolean;
  /** The `Upload-Metadata` header as it came: tus asks for it back. */
  metadata: string;
  status: "receiving" | "done";
  result: unknown;
  expiresAt: Date;
}

export interface UploadProgress {
  offset: number;
  leaseUntil: Date;
  expiresAt: Date;
}

/**
 * The uploads in progress. One writer at a time holds an upload, by a token with a deadline: what another one writes after losing it
 * never counts. Every change says whether it still held it.
 */
export interface UploadStore {
  /** False when the id is taken. */
  create(record: UploadRecord): Promise<boolean>;
  find(id: string): Promise<UploadRecord | null>;
  /** Takes the upload for one writer. Null when somebody holds it, when it is done or when it is gone. */
  claim(id: string, token: string, now: Date, until: Date): Promise<UploadRecord | null>;
  /** Saves how far it got and keeps holding it. The offset never goes back: a late renewal does not undo what came after it. */
  advance(id: string, token: string, progress: UploadProgress): Promise<boolean>;
  release(id: string, token: string): Promise<void>;
  finish(id: string, token: string, result: unknown, expiresAt: Date): Promise<boolean>;
  /** With a token, only if that writer still holds it. */
  remove(id: string, token?: string): Promise<boolean>;
  /** What this person has on the way, without what is past its time. */
  usage(ownerId: string, now: Date): Promise<{ count: number; bytes: number }>;
  /** Uploads past their time that nobody holds. */
  expired(now: Date, limit: number): Promise<UploadRecord[]>;
}

/** The part of a record the file store works with. */
export interface FileTarget {
  fileId: string;
  /** Null while it is not known: something is being received without saying how large it is. */
  size: number | null;
  handle: string | null;
}

/** The bytes. Ids are a UUID, or a UUID with a suffix (`<id>.preview`) for what goes along with a file. */
export interface FileStore {
  /** Prepares to receive. What it answers is kept with the upload. */
  begin(target: { fileId: string; size: number | null; isDirect: boolean }): Promise<string | null>;
  /**
   * Writes from `offset` on and answers how far it got. Everything up to there survives a crash. What is past `offset` from an
   * earlier attempt is written over. `onSaved` reports each step that is already safe.
   */
  append(
    target: FileTarget,
    offset: number,
    chunks: AsyncIterable<Uint8Array>,
    onSaved?: (offset: number) => void,
  ): Promise<number>;
  /** Makes the file whole. Asked twice, the second does nothing. Throws `IncompleteFileError` when bytes are missing. */
  finish(target: FileTarget & { size: number }): Promise<void>;
  /** Throws away what arrived of an upload that will not finish. Never touches a finished file: that is `remove`. */
  discard(target: FileTarget): Promise<void>;
  /** A finished file, to read whole or in parts (`slice`). Null when there is none. */
  read(fileId: string): Promise<Blob | null>;
  /** Writes a whole small file at once, such as a preview. */
  put(fileId: string, bytes: Uint8Array, contentType?: string): Promise<void>;
  /** Removing what is not there is not an error. */
  remove(fileId: string): Promise<void>;
  /** How a browser sends straight to the storage. Without it, everything passes through the server. */
  direct?: {
    parts(size: number): { size: number; count: number };
    /** An address that takes this part, of this size and nothing else, until the upload finishes or the time is over. */
    sign(
      target: FileTarget & { size: number },
      part: { number: number; size: number },
      expiresInSeconds: number,
    ): string | Promise<string>;
    /** The parts that arrived: all, or those numbered from `from` up to before `to`. */
    received(
      target: FileTarget & { size: number },
      range?: { from: number; to: number },
    ): Promise<readonly { number: number; size: number }[]>;
  };
}

/** Bytes that should be there are not. */
export class IncompleteFileError extends Error {
  override name = "IncompleteFileError";
}

const FILE_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}(\.[a-z0-9-]{1,32})?$/;
/** A file id never leaves the place the store gives it. */
export function assertFileId(fileId: string): void {
  if (!FILE_ID.test(fileId)) throw new RangeError("not the id of a file");
}

// What the server and the browser share: the rule of each kind of upload, the codes and the wire format. No server code here.
// The wire format is tus 1.0.0 (https://tus.io/protocols/resumable-upload), so any tus client can send to this server.

export const TUS_VERSION = "1.0.0";
export const OFFSET_CONTENT_TYPE = "application/offset+octet-stream";
export const DEFAULT_UPLOAD_PATH = "/uploads";

/** Why an upload was refused. Stable: the screen turns each one into text. Your own refusals add to these. */
export const UPLOAD_ERRORS = [
  "unauthenticated",
  "invalid_request",
  "unknown_kind",
  "invalid_input",
  "invalid_name",
  "empty_file",
  "file_too_large",
  "type_not_allowed",
  "too_many_uploads",
  "not_found",
  "offset_mismatch",
  "checksum_mismatch",
  "busy",
  "unavailable",
] as const;
export type UploadErrorCode = (typeof UPLOAD_ERRORS)[number];

export class UploadDeclarationError extends Error {
  override name = "UploadDeclarationError";
}

/** The rule of one kind of file, declared once and checked on both sides. */
export interface UploadPolicy {
  /** Unique, `a-z0-9.:_-`: `task.attachment`, `person.photo`. */
  kind: string;
  maxBytes: number;
  /** `image/png`, or a family such as `image/*`. Without it, any file. */
  accept?: readonly string[];
  /** A file with nothing in it is refused unless this is true. */
  allowEmpty?: boolean;
  /** The bytes go from the browser straight to the storage, when the file store can. Default false. */
  isDirect?: boolean;
}

const KIND = /^[a-z0-9][a-z0-9.:_-]{0,63}$/;
const TYPE = /^[a-z]+\/(\*|[a-z0-9][a-z0-9.+-]*)$/;

export function defineUploadPolicy<const Policy extends UploadPolicy>(policy: Policy): Policy {
  if (!KIND.test(policy.kind))
    throw new UploadDeclarationError(
      `defineUploadPolicy: "${policy.kind}" is not a valid kind. Use a-z, 0-9 and . : _ -, e.g. "task.attachment".`,
    );
  if (!Number.isSafeInteger(policy.maxBytes) || policy.maxBytes < 1)
    throw new UploadDeclarationError(
      `defineUploadPolicy("${policy.kind}"): maxBytes must be a whole number of bytes, e.g. 25 * 1024 * 1024.`,
    );
  if (policy.accept?.length === 0)
    throw new UploadDeclarationError(
      `defineUploadPolicy("${policy.kind}"): accept is empty, so nothing would pass. Leave it out to take any file.`,
    );
  for (const type of policy.accept ?? [])
    if (!TYPE.test(type))
      throw new UploadDeclarationError(
        `defineUploadPolicy("${policy.kind}"): "${type}" is not a content type. Write "image/png" or "image/*", in small letters and not an extension.`,
      );
  return policy;
}

export const isTypeAccepted = (policy: UploadPolicy, contentType: string): boolean =>
  !policy.accept ||
  policy.accept.some((type) =>
    type.endsWith("/*") ? contentType.startsWith(type.slice(0, -1)) : contentType === type,
  );

/**
 * What can be refused before a byte is sent. The browser guesses the type by the name, so one it does not know is left for the
 * server, which looks inside the file.
 */
export function checkFile(
  policy: UploadPolicy,
  file: { size: number; type?: string },
): UploadErrorCode | null {
  if (file.size === 0 && !policy.allowEmpty) return "empty_file";
  if (file.size > policy.maxBytes) return "file_too_large";
  // With a spreadsheet program installed, Windows calls a CSV this.
  const isGuess = !file.type || file.type === "application/vnd.ms-excel";
  if (!isGuess && !isTypeAccepted(policy, file.type as string)) return "type_not_allowed";
  return null;
}

export interface UploadView {
  id: string;
  kind: string;
  name: string;
  size: number;
  /** How many bytes are safe on the server: an interrupted upload continues from here. */
  offset: number;
  status: "receiving" | "done";
  /** What the declaration answered when the file arrived. Only when `done`. */
  result?: unknown;
  expiresAt: string;
  /** The file goes straight to the storage, in this many parts of this size. */
  parts?: { size: number; count: number };
}

/** Where one part of a file goes, on the storage itself. */
export interface SignedPart {
  number: number;
  url: string;
  offset: number;
  size: number;
}

/** The next parts to send. What arrived before is skipped. */
export interface SignedParts {
  parts: SignedPart[];
  /** Where to ask from for more. Null when there are no others. */
  next: number | null;
}

export interface UploadErrorBody {
  error: { code: string } & Record<string, unknown>;
}

export type FileKind = "image" | "video" | "audio" | "pdf" | "file";
const SHOWN: Record<string, FileKind> = {
  "image/png": "image",
  "image/jpeg": "image",
  "image/gif": "image",
  "image/webp": "image",
  "image/avif": "image",
  "video/mp4": "video",
  "video/webm": "video",
  "video/quicktime": "video",
  "audio/mpeg": "audio",
  "audio/mp4": "audio",
  "audio/wav": "audio",
  "audio/ogg": "audio",
  "audio/flac": "audio",
  "application/pdf": "pdf",
};

/**
 * How a browser shows the file by itself, safely. Everything else is `file` and is only downloaded: a page or an SVG opened on your
 * own address could act as the person who opened it.
 */
export const fileKind = (contentType: string): FileKind =>
  Object.hasOwn(SHOWN, contentType) ? (SHOWN[contentType] as FileKind) : "file";

const toBase64 = (text: string): string => {
  let binary = "";
  for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte);
  return btoa(binary);
};

/** The `Upload-Metadata` header: keys in the open, values in base64. */
export const encodeMetadata = (values: Record<string, string | undefined>): string =>
  Object.entries(values)
    .flatMap(([key, value]) =>
      value === undefined ? [] : [value === "" ? key : `${key} ${toBase64(value)}`],
    )
    .join(",");

/** Null when the header is not well formed. */
export function decodeMetadata(header: string): Record<string, string> | null {
  const values: Record<string, string> = Object.create(null);
  if (header.trim() === "") return values;
  for (const pair of header.split(",")) {
    const [key, value = "", ...rest] = pair.trim().split(" ");
    if (!key || rest.length > 0 || key in values) return null;
    try {
      const bytes = Uint8Array.from(atob(value), (letter) => letter.charCodeAt(0));
      values[key] = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      return null;
    }
  }
  return values;
}

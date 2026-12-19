// What a file is, by what is inside it. The name and the browser can say anything.

/** How many bytes `detectContentType` looks at. */
export const DETECT_BYTES = 4_096;
export const UNKNOWN_TYPE = "application/octet-stream";

const OFFICE: Record<string, string> = {
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  odt: "application/vnd.oasis.opendocument.text",
  ods: "application/vnd.oasis.opendocument.spreadsheet",
  odp: "application/vnd.oasis.opendocument.presentation",
  epub: "application/epub+zip",
};
const OLD_OFFICE: Record<string, string> = {
  doc: "application/msword",
  xls: "application/vnd.ms-excel",
  ppt: "application/vnd.ms-powerpoint",
};
/** Plain text has no signature: the name chooses among these, all harmless. A page is never one of them. */
const TEXT: Record<string, string> = {
  txt: "text/plain",
  log: "text/plain",
  csv: "text/csv",
  tsv: "text/tab-separated-values",
  md: "text/markdown",
  json: "application/json",
};

const FTYP: Record<string, string> = {
  "qt  ": "video/quicktime",
  "M4A ": "audio/mp4",
  "M4B ": "audio/mp4",
  heic: "image/heic",
  heix: "image/heic",
  hevc: "image/heic",
  mif1: "image/heif",
  msf1: "image/heif",
  avif: "image/avif",
  avis: "image/avif",
};

function isText(head: Uint8Array): boolean {
  if (head.includes(0)) return false;
  try {
    // A cut in the middle of a letter at the end is not an error.
    new TextDecoder("utf-8", { fatal: true }).decode(head, { stream: true });
    return true;
  } catch {
    return false;
  }
}

/** The content type by the first bytes; the name only chooses inside a family that is safe whichever it is. */
export function detectContentType(head: Uint8Array, name = ""): string {
  const text = (from: number, to: number) => String.fromCharCode(...head.subarray(from, to));
  const starts = (...bytes: number[]) => bytes.every((byte, index) => head[index] === byte);
  const extension = /\.([a-z0-9]{1,8})$/i.exec(name)?.[1]?.toLowerCase() ?? "";
  const among = (types: Record<string, string>) =>
    Object.hasOwn(types, extension) ? types[extension] : undefined;

  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "image/png";
  if (starts(0xff, 0xd8, 0xff)) return "image/jpeg";
  if (text(0, 6) === "GIF87a" || text(0, 6) === "GIF89a") return "image/gif";
  if (text(0, 4) === "RIFF") {
    if (text(8, 12) === "WEBP") return "image/webp";
    if (text(8, 12) === "WAVE") return "audio/wav";
    if (text(8, 12) === "AVI ") return "video/x-msvideo";
  }
  if (text(4, 8) === "ftyp") return FTYP[text(8, 12)] ?? "video/mp4";
  if (starts(0x1a, 0x45, 0xdf, 0xa3))
    return text(0, 64).includes("webm") ? "video/webm" : "video/x-matroska";
  if (text(0, 5) === "%PDF-") return "application/pdf";
  if (text(0, 4) === "OggS") return "audio/ogg";
  if (text(0, 4) === "fLaC") return "audio/flac";
  // Layer III only: an AAC stream starts almost the same.
  if (text(0, 3) === "ID3" || (head[0] === 0xff && ((head[1] ?? 0) & 0xe6) === 0xe2))
    return "audio/mpeg";
  if (starts(0x50, 0x4b, 0x03, 0x04) || starts(0x50, 0x4b, 0x05, 0x06))
    return among(OFFICE) ?? "application/zip";
  if (starts(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1))
    return among(OLD_OFFICE) ?? UNKNOWN_TYPE;
  if (starts(0x1f, 0x8b)) return "application/gzip";
  if (starts(0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c)) return "application/x-7z-compressed";
  if (text(0, 4) === "Rar!") return "application/vnd.rar";
  if (starts(0x49, 0x49, 0x2a, 0x00) || starts(0x4d, 0x4d, 0x00, 0x2a)) return "image/tiff";
  const named = among(TEXT);
  return named && isText(head) ? named : UNKNOWN_TYPE;
}

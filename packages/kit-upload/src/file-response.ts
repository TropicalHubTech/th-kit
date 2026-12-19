// Answers a file over HTTP: safe to open, in parts for video and large files, and not sent again when the browser has it.
import { UNKNOWN_TYPE } from "./detect.ts";
import { fileKind } from "./protocol.ts";

const encode = (text: string) =>
  encodeURIComponent(text).replace(
    /[!'()*]/g,
    (letter) => `%${letter.charCodeAt(0).toString(16).toUpperCase()}`,
  );

/** The RFC 5987 form: any name, in any language, without a way out of the header. */
export const contentDisposition = (kind: "inline" | "attachment", name?: string): string =>
  name === undefined ? kind : `${kind}; filename*=UTF-8''${encode(name)}`;

export interface FileResponseOptions {
  contentType: string;
  /** The name it is saved with. */
  name?: string;
  /** `show` opens in the browser what is safe to open and downloads the rest. `download` always downloads. Default `show`. */
  as?: "show" | "download";
  /** Changes when the bytes change: the file id is enough. With it the browser does not fetch the same file twice. */
  etag?: string;
  /**
   * Default `private, no-cache`: the browser keeps it and asks every time, so access that ended counts at once. Use
   * `public, max-age=31536000, immutable` only for what anybody may see.
   */
  cacheControl?: string;
  /** Which pages may embed it. Default `same-origin`; `same-site` when the pages live in another subdomain. */
  embeddedBy?: "same-origin" | "same-site" | "cross-origin";
}

/** One range, as browsers ask. Undefined when there is none to honour, null when it is outside the file. */
function readRange(
  header: string | null,
  size: number,
): { start: number; end: number } | null | undefined {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header ?? "");
  if (!match) return undefined;
  const [, first = "", last = ""] = match;
  if (first === "" && last === "") return undefined;
  if (first === "") {
    const length = Math.min(Number(last), size);
    return length === 0 ? null : { start: size - length, end: size };
  }
  const start = Number(first);
  if (last !== "" && Number(last) < start) return undefined;
  if (start >= size) return null;
  return { start, end: last === "" ? size : Math.min(Number(last) + 1, size) };
}

export function fileResponse(request: Request, file: Blob, options: FileResponseOptions): Response {
  const { contentType, name, as = "show", cacheControl = "private, no-cache" } = options;
  const kind = fileKind(contentType);
  const isShown = as === "show" && kind !== "file";
  const headers = new Headers({
    "accept-ranges": "bytes",
    "cache-control": cacheControl,
    "content-disposition": contentDisposition(isShown ? "inline" : "attachment", name),
    // The browser never guesses a type of its own, and a page of another site never embeds the file.
    "x-content-type-options": "nosniff",
    "cross-origin-resource-policy": options.embeddedBy ?? "same-origin",
    // The PDF viewer of the browser does not open inside a sandbox.
    "content-security-policy":
      kind === "pdf"
        ? "default-src 'none'; style-src 'unsafe-inline'"
        : "default-src 'none'; sandbox",
  });
  const etag = options.etag === undefined ? null : `"${encode(options.etag)}"`;
  if (etag) headers.set("etag", etag);
  const known = request.headers.get("if-none-match");
  if (etag && known?.split(",").some((one) => one.trim().replace(/^W\//, "") === etag))
    return new Response(null, { status: 304, headers });

  headers.set("content-type", contentType === "" ? UNKNOWN_TYPE : contentType);
  // A part of another version of the file would not fit the one the browser has.
  const condition = request.headers.get("if-range");
  const isSameFile = condition === null || condition === etag;
  const range = isSameFile ? readRange(request.headers.get("range"), file.size) : undefined;
  if (range === null) {
    headers.set("content-range", `bytes */${file.size}`);
    headers.delete("content-type");
    return new Response(null, { status: 416, headers });
  }
  const part = range ? file.slice(range.start, range.end, contentType) : file;
  if (range) headers.set("content-range", `bytes ${range.start}-${range.end - 1}/${file.size}`);
  headers.set("content-length", String(range ? range.end - range.start : file.size));
  const isHead = request.method === "HEAD";
  return new Response(isHead ? null : part.stream(), { status: range ? 206 : 200, headers });
}

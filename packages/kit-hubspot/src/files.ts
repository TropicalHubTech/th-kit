// The file manager: metadata, search, upload, and a private file's content through its signed URL. That URL is a secret: it
// is returned as data and never appears in an error, a label or a warning, and the token is never sent to it.
import { HubspotError } from "./errors.ts";
import type { DownloadedFile, HelpDesk, HubspotFile, SignedUrl } from "./help-desk-types.ts";
import { causeOf, invalid, toEntity, unreadable, type Transport } from "./transport.ts";

const DEFAULT_MAX_BYTES = 25 * 1024 * 1024;
const MAX_REDIRECTS = 3;
/** A content takes as long as it is large: far more than a call of the API. */
const DOWNLOAD_TIMEOUT_MS = 5 * 60_000;
/** The longest delay a timer takes: past it, a runtime either refuses the number or fires at once. */
const LONGEST_TIMEOUT_MS = 2 ** 31 - 1;
/** HubSpot's own domains, where its signed URLs and their redirects lead. */
const HUBSPOT_HOSTS =
  /(^|\.)(hubapi\.com|hubspot\.com|hubspot\.net|hubspotusercontent(\d+|-[a-z]{2}\d+)?\.net)$/;

type ReadOperation = "files.download" | "files.readSigned";

const unavailable = (operation: ReadOperation, status: number | null, cause?: unknown) =>
  new HubspotError({
    kind: "unavailable",
    operation,
    status,
    ...(cause === undefined ? {} : { cause: causeOf(cause) }),
    hint: "the content could not be downloaded: ask for it again",
  });

/** A limit of a download as the caller gave it: a number above zero, and at most `max`. */
function positive(
  operation: ReadOperation,
  value: number,
  name: string,
  max = Number.MAX_VALUE,
): number {
  if (!Number.isFinite(value) || value <= 0 || value > max)
    throw invalid(operation, `${name} must be a number above zero and at most ${max}`);
  return value;
}

/** The file is larger than the caller allowed. */
const tooLarge = (operation: ReadOperation, maxBytes: number) =>
  new HubspotError({
    kind: "validation",
    operation,
    hint: `the file is larger than maxBytes (${maxBytes})`,
    isTooLarge: true,
  });

/** `maxBytes` and `timeoutMs` of a read of a content, checked before anything is asked for. */
function readLimits(
  operation: ReadOperation,
  options: { maxBytes?: number; timeoutMs?: number },
): { maxBytes: number; timeoutMs: number } {
  return {
    maxBytes: positive(operation, options.maxBytes ?? DEFAULT_MAX_BYTES, "maxBytes"),
    timeoutMs: Math.ceil(
      positive(
        operation,
        options.timeoutMs ?? DOWNLOAD_TIMEOUT_MS,
        "timeoutMs",
        LONGEST_TIMEOUT_MS,
      ),
    ),
  };
}

export function createFiles(transport: Transport): Pick<HelpDesk, "files"> {
  const { object, page, doFetch, base } = transport;

  /** A hop of a download: HubSpot's hosts over https, or the API's own origin (the fake, a local stand-in). */
  const isFileUrl = (url: URL) =>
    url.protocol === "https:"
      ? url.origin === base.origin || HUBSPOT_HOSTS.test(url.hostname)
      : // A blob: URL has the origin of the address inside it, so the protocol is checked too.
        url.protocol === "http:" && url.origin === base.origin;

  /** The answer that holds the content, one redirect at a time, so that no hop leaves HubSpot. */
  async function follow(
    operation: ReadOperation,
    address: string,
    signal: AbortSignal,
  ): Promise<Response> {
    let next = address;
    let from: URL | undefined;
    for (let hop = 0; ; hop += 1) {
      const url = URL.canParse(next, from?.href) ? new URL(next, from) : undefined;
      if (!url || !isFileUrl(url))
        throw new HubspotError({
          kind: "unsupported",
          operation,
          hint: "the signed URL leads outside HubSpot's hosts, so it was not fetched: use signedUrl if you trust it",
        });
      // No authorization header: the signed URL is the credential, and the token stays with the API host.
      const response = await doFetch(url.href, { method: "GET", redirect: "manual", signal });
      const location = response.headers.get("location");
      if (response.status < 300 || response.status >= 400 || !location) return response;
      await response.body?.cancel();
      if (hop === MAX_REDIRECTS) throw unavailable(operation, response.status);
      next = location;
      from = url;
    }
  }

  async function signedUrl(
    name: "files.signedUrl" | "files.download",
    fileId: string,
    expirationSeconds?: number,
  ): Promise<SignedUrl> {
    const { call, status, body } = await object(name, {
      params: { fileId },
      query: { expirationSeconds },
    });
    if (typeof body.url !== "string" || !body.url) throw unreadable(call, status);
    return { ...(body as unknown as SignedUrl) };
  }

  /**
   * The body of a signed URL in chunks, one deadline for the whole of it, refused as soon as it passes `maxBytes`. `onResponse`
   * sees the answer before the first chunk.
   */
  async function* stream(
    operation: ReadOperation,
    address: string,
    limits: { maxBytes: number; timeoutMs: number },
    onResponse?: (response: Response) => void,
  ): AsyncGenerator<Uint8Array, void, void> {
    let response: Response;
    try {
      response = await follow(operation, address, AbortSignal.timeout(limits.timeoutMs));
    } catch (error) {
      if (error instanceof HubspotError) throw error;
      throw unavailable(operation, null, error);
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw unavailable(operation, response.status);
    }
    onResponse?.(response);
    if (Number(response.headers.get("content-length") ?? 0) > limits.maxBytes) {
      await response.body?.cancel();
      throw tooLarge(operation, limits.maxBytes);
    }
    let size = 0;
    try {
      for await (const chunk of response.body ?? []) {
        size += chunk.byteLength;
        if (size > limits.maxBytes) throw tooLarge(operation, limits.maxBytes);
        yield chunk;
      }
    } catch (error) {
      if (error instanceof HubspotError) throw error;
      throw unavailable(operation, response.status, error);
    }
  }

  return {
    files: {
      async get(fileId) {
        const { call, status, body } = await object("files.get", { params: { fileId } });
        return toEntity<HubspotFile>(body, call, status);
      },

      search: (query = {}) => {
        const { ids, ...rest } = query;
        return page<HubspotFile>(
          "files.search",
          { query: { ...rest, ids: ids?.length ? ids.join(",") : undefined } },
          toEntity<HubspotFile>,
        );
      },

      signedUrl: (fileId, options = {}) =>
        signedUrl("files.signedUrl", fileId, options.expirationSeconds),

      readSigned(url, options = {}) {
        return stream("files.readSigned", url, readLimits("files.readSigned", options));
      },

      async download(fileId, options = {}): Promise<DownloadedFile> {
        const limits = readLimits("files.download", options);
        const signed = await signedUrl("files.download", fileId);
        if (typeof signed.size === "number" && signed.size > limits.maxBytes)
          throw tooLarge("files.download", limits.maxBytes);
        let contentType: string | null = null;
        const chunks: Uint8Array[] = [];
        let size = 0;
        for await (const chunk of stream("files.download", signed.url, limits, (response) => {
          contentType = response.headers.get("content-type");
        })) {
          chunks.push(chunk);
          size += chunk.byteLength;
        }
        const content = new Uint8Array(size);
        let offset = 0;
        for (const chunk of chunks) {
          content.set(chunk, offset);
          offset += chunk.byteLength;
        }
        return {
          content,
          ...(signed.name === undefined ? {} : { name: signed.name }),
          ...(signed.extension === undefined ? {} : { extension: signed.extension }),
          contentType,
        };
      },

      async upload(input) {
        const { folderId, folderPath, fileName, access } = input;
        if (Boolean(folderId) === Boolean(folderPath))
          throw invalid("files.upload", "give exactly one of folderId and folderPath");
        const form = new FormData();
        const content = input.content instanceof Blob ? input.content : new Blob([input.content]);
        form.set("file", content, fileName);
        form.set("fileName", fileName);
        form.set("options", JSON.stringify({ access }));
        if (folderId) form.set("folderId", folderId);
        else if (folderPath) form.set("folderPath", folderPath);
        const { call, status, body } = await object("files.upload", { form });
        return toEntity<HubspotFile>(body, call, status);
      },
    },
  };
}

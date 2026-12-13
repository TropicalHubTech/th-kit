// The file manager: metadata, search, upload, and a private file's content through its signed URL. That URL is a secret: it
// is returned as data and never appears in an error, a label or a warning, and the token is never sent to it.
import { HubspotError } from "./errors.ts";
import type { DownloadedFile, HelpDesk, HubspotFile, SignedUrl } from "./help-desk-types.ts";
import {
  causeOf,
  invalid,
  isAllowedUrl,
  toEntity,
  unreadable,
  type Transport,
} from "./transport.ts";

const DEFAULT_MAX_BYTES = 25 * 1024 * 1024;

export function createFiles(transport: Transport): Pick<HelpDesk, "files"> {
  const { object, page, doFetch, timeoutMs } = transport;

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

  /** The body of a download, refused as soon as it passes the limit. */
  async function readCapped(
    response: Response,
    maxBytes: number,
  ): Promise<Uint8Array<ArrayBuffer>> {
    const tooLarge = () =>
      invalid("files.download", `the file is larger than maxBytes (${maxBytes})`);
    if (Number(response.headers.get("content-length") ?? 0) > maxBytes) {
      await response.body?.cancel();
      throw tooLarge();
    }
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of response.body ?? []) {
      size += chunk.byteLength;
      if (size > maxBytes) throw tooLarge();
      chunks.push(chunk);
    }
    const content = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      content.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return content;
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

      async download(fileId, options = {}): Promise<DownloadedFile> {
        const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
        const signed = await signedUrl("files.download", fileId);
        if (typeof signed.size === "number" && signed.size > maxBytes)
          throw invalid("files.download", `the file is larger than maxBytes (${maxBytes})`);
        const unavailable = (status: number | null, cause?: unknown) =>
          new HubspotError({
            kind: "unavailable",
            operation: "files.download",
            status,
            ...(cause === undefined ? {} : { cause: causeOf(cause) }),
            hint: "the content could not be downloaded: ask for it again",
          });
        if (!isAllowedUrl(signed.url)) throw unavailable(null);
        let response: Response;
        try {
          // No authorization header: the signed URL is the credential, and the token stays with the API host.
          response = await doFetch(signed.url, {
            method: "GET",
            signal: AbortSignal.timeout(timeoutMs),
          });
        } catch (error) {
          throw unavailable(null, error);
        }
        if (!response.ok) throw unavailable(response.status);
        let content: Uint8Array<ArrayBuffer>;
        try {
          content = await readCapped(response, maxBytes);
        } catch (error) {
          if (error instanceof HubspotError) throw error;
          throw unavailable(response.status, error);
        }
        return {
          content,
          ...(signed.name === undefined ? {} : { name: signed.name }),
          ...(signed.extension === undefined ? {} : { extension: signed.extension }),
          contentType: response.headers.get("content-type"),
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

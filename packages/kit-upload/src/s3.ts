// Files in S3, or in anything that speaks it (R2, MinIO, Spaces). A large file is a multipart upload: it continues where it stopped,
// also on another instance, and only one part is ever in memory.
import { S3Client } from "bun";
import { UNKNOWN_TYPE } from "./detect.ts";
import { contentDisposition } from "./file-response.ts";
import { fileKind } from "./protocol.ts";
import { assertFileId, type FileStore, type FileTarget, IncompleteFileError } from "./types.ts";

const MIB = 1024 * 1024;
/** What S3 asks of every part but the last. */
const MIN_PART_BYTES = 5 * MIB;
const MAX_PARTS = 10_000;

export interface S3FileStoreOptions {
  bucket: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken?: string;
  /** Only for what is not AWS: `https://<account>.r2.cloudflarestorage.com`. */
  endpoint?: string;
  /** Where in the bucket, e.g. `uploads/`. */
  prefix?: string;
  /** Default 8 MiB, and larger by itself for files that would not fit in 10,000 parts. At least 5 MiB. */
  partBytes?: number;
  /** Tries again what failed for a moment. Default 3. */
  attempts?: number;
}

export interface S3FileStore extends FileStore {
  /** An address that opens the file straight from the storage, for a while. Anyone who has it can open it until then. */
  signedUrl(
    fileId: string,
    options: {
      expiresInSeconds: number;
      name?: string;
      contentType?: string;
      /** `show` opens in the browser what is safe to open and downloads the rest. Default `download`. */
      as?: "show" | "download";
    },
  ): string;
}

type Query = Record<string, string>;

const sha256 = (text: string) => new Bun.CryptoHasher("sha256").update(text).digest("hex");
const hmac = (key: string | Uint8Array, text: string) =>
  new Bun.CryptoHasher("sha256", key).update(text).digest();
const encode = (text: string) =>
  encodeURIComponent(text).replace(
    /[!'()*]/g,
    (letter) => `%${letter.charCodeAt(0).toString(16).toUpperCase()}`,
  );
const tag = (xml: string, name: string): string | null =>
  new RegExp(`<${name}>([^<]*)</${name}>`).exec(xml)?.[1] ?? null;
const readAll = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer());

export function createS3FileStore(options: S3FileStoreOptions): S3FileStore {
  const { bucket, region, prefix = "", partBytes = 8 * MIB, attempts = 3 } = options;
  if (partBytes < MIN_PART_BYTES)
    throw new RangeError("createS3FileStore: partBytes must be at least 5 MiB, S3 refuses less.");
  const base = new URL(options.endpoint ?? `https://s3.${region}.amazonaws.com`);
  const client = new S3Client({
    bucket,
    region,
    accessKeyId: options.accessKeyId,
    secretAccessKey: options.secretAccessKey,
    ...(options.sessionToken ? { sessionToken: options.sessionToken } : {}),
    endpoint: base.origin,
  });

  const keyOf = (fileId: string) => {
    assertFileId(fileId);
    return `${prefix}${fileId}`;
  };

  /** AWS Signature Version 4, in the address: the same one works for this server and for a browser. */
  function sign(
    method: string,
    key: string,
    query: Query,
    expiresInSeconds: number,
    contentLength?: number,
  ): string {
    // With the length signed, the address takes a body of that size and no other.
    const headers = [
      ...(contentLength === undefined ? [] : [`content-length:${contentLength}`]),
      `host:${base.host}`,
    ];
    const signed = headers.map((header) => header.split(":")[0]).join(";");
    const now = new Date().toISOString().replace(/[-:]|\.\d{3}/g, "");
    const scope = `${now.slice(0, 8)}/${region}/s3/aws4_request`;
    const path = `/${encode(bucket)}/${key.split("/").map(encode).join("/")}`;
    const all: Query = {
      ...query,
      "X-Amz-Algorithm": "AWS4-HMAC-SHA256",
      "X-Amz-Credential": `${options.accessKeyId}/${scope}`,
      "X-Amz-Date": now,
      "X-Amz-Expires": String(expiresInSeconds),
      "X-Amz-SignedHeaders": signed,
      ...(options.sessionToken ? { "X-Amz-Security-Token": options.sessionToken } : {}),
    };
    const search = Object.entries(all)
      .map(([name, value]) => [encode(name), encode(value)] as const)
      .toSorted(([first], [second]) => (first < second ? -1 : 1))
      .map(([name, value]) => `${name}=${value}`)
      .join("&");
    const canonical = [method, path, search, ...headers, "", signed, "UNSIGNED-PAYLOAD"];
    const text = ["AWS4-HMAC-SHA256", now, scope, sha256(canonical.join("\n"))].join("\n");
    const signingKey = [region, "s3", "aws4_request"].reduce<Uint8Array>(
      (previous, part) => hmac(previous, part),
      hmac(`AWS4${options.secretAccessKey}`, now.slice(0, 8)),
    );
    const signature = hmac(signingKey, text).toString("hex");
    return `${base.origin}${path}?${search}&X-Amz-Signature=${signature}`;
  }

  async function send(
    method: string,
    key: string,
    query: Query = {},
    body?: Uint8Array | string,
    headers: Record<string, string> = {},
  ): Promise<{ status: number; text: string; headers: Headers }> {
    for (let attempt = 1; ; attempt += 1) {
      const failure = await fetch(sign(method, key, query, 3_600), {
        method,
        headers,
        ...(body === undefined ? {} : { body: body as BodyInit }),
      }).then(
        async (response) => {
          const text = await response.text();
          // Completing a file may answer 200 and say inside that it failed.
          const isError = response.status >= 400 || text.includes("<Error>");
          if (!isError)
            return { answer: { status: response.status, text, headers: response.headers } };
          const isPassing =
            response.status >= 500 || response.status === 429 || response.status === 200;
          return { isPassing, status: response.status, code: tag(text, "Code") };
        },
        () => ({ isPassing: true, status: 0, code: "network" }),
      );
      if ("answer" in failure) return failure.answer as never;
      if (!failure.isPassing || attempt >= attempts)
        throw new S3Error(method, failure.status, failure.code);
      await Bun.sleep(100 * 2 ** attempt * (0.5 + Math.random() / 2));
    }
  }

  const partSizeOf = (size: number | null) =>
    size === null ? partBytes : Math.max(partBytes, Math.ceil(size / MAX_PARTS / MIB) * MIB);
  const isSingle = (size: number | null) => size !== null && size <= partSizeOf(size);

  /** What is past the last whole part: S3 takes no small part before the end, so it waits in a file of its own. */
  const tailKey = (key: string, part: number) => `${key}.tail-${part}`;
  const removeKey = (key: string) => send("DELETE", key);
  async function removeTails(key: string): Promise<void> {
    for (;;) {
      const { text } = await send("GET", "", { "list-type": "2", prefix: `${key}.tail-` });
      // Rebuilt from the number: a name with `&` comes escaped in the list.
      const tails = [...text.matchAll(/\.tail-(\d+)<\/Key>/g)].map(([, part]) => Number(part));
      for (let from = 0; from < tails.length; from += 20)
        await Promise.all(
          tails.slice(from, from + 20).map((part) => removeKey(tailKey(key, part))),
        );
      if (tag(text, "IsTruncated") !== "true" || tails.length === 0) return;
    }
  }

  async function sizeOf(key: string): Promise<number | null> {
    try {
      return Number((await send("HEAD", key)).headers.get("content-length"));
    } catch (error) {
      if (error instanceof S3Error && error.status === 404) return null;
      throw error;
    }
  }

  async function partsOf(key: string, uploadId: string, range = { from: 1, to: MAX_PARTS + 1 }) {
    const parts: { number: number; etag: string; size: number }[] = [];
    let marker = String(range.from - 1);
    for (;;) {
      const query = { uploadId, "part-number-marker": marker };
      const { text } = await send("GET", key, query);
      for (const [, part = ""] of text.matchAll(/<Part>([\s\S]*?)<\/Part>/g))
        parts.push({
          number: Number(tag(part, "PartNumber")),
          etag: (tag(part, "ETag") ?? "").replaceAll("&quot;", '"').replaceAll("&#34;", '"'),
          size: Number(tag(part, "Size")),
        });
      const next = tag(text, "NextPartNumberMarker");
      if (tag(text, "IsTruncated") !== "true" || !next || Number(next) >= range.to - 1)
        return parts.filter((part) => part.number < range.to);
      marker = next;
    }
  }

  const writePart = ({ fileId, handle }: FileTarget, part: number, bytes: Uint8Array) =>
    handle === null
      ? send("PUT", keyOf(fileId), {}, bytes)
      : send("PUT", keyOf(fileId), { partNumber: String(part), uploadId: handle }, bytes);

  const total = (parts: readonly { size: number }[]) =>
    parts.reduce((sum, part) => sum + part.size, 0);

  return {
    async begin({ fileId, size, isDirect }) {
      // One that comes from the browser is always in parts, also when it is small: once the upload is finished the addresses of its
      // parts are worth nothing, and what was checked cannot be changed.
      if (isSingle(size) && !isDirect) return null;
      const { text } = await send("POST", keyOf(fileId), { uploads: "" });
      const uploadId = tag(text, "UploadId");
      if (!uploadId) throw new S3Error("POST", 200, "no upload id");
      return uploadId;
    },

    async append(target, offset, chunks, onSaved) {
      if (offset === target.size) return offset;
      const key = keyOf(target.fileId);
      const partSize = partSizeOf(target.size);
      let part = Math.floor(offset / partSize) + 1;
      let filled = offset % partSize;
      const buffer = new Uint8Array(Math.min(partSize, target.size ?? partSize));
      if (filled > 0) {
        const tail = await readAll(client.file(tailKey(key, part)).slice(0, filled)).catch(
          () => null,
        );
        if (tail?.byteLength !== filled) throw new IncompleteFileError(target.fileId);
        buffer.set(tail);
      }
      let position = offset;
      let isTailSaved = true;
      for await (const chunk of chunks) {
        for (let from = 0; from < chunk.byteLength;) {
          const piece = chunk.subarray(from, from + buffer.byteLength - filled);
          buffer.set(piece, filled);
          from += piece.byteLength;
          filled += piece.byteLength;
          position += piece.byteLength;
          isTailSaved = false;
          if (filled < partSize && position !== target.size) continue;
          await writePart(target, part, buffer.subarray(0, filled));
          part += 1;
          filled = 0;
          isTailSaved = true;
          onSaved?.(position);
        }
      }
      if (!isTailSaved) await send("PUT", tailKey(key, part), {}, buffer.subarray(0, filled));
      // The earlier tail stays until the end: if saving the new offset fails, the upload continues from there.
      return position;
    },

    async finish(target) {
      const key = keyOf(target.fileId);
      const { size, handle } = target;
      if (handle === null) {
        if ((await sizeOf(key)) !== size) {
          if (size > 0) throw new IncompleteFileError(target.fileId);
          await send("PUT", key, {}, new Uint8Array());
        }
        return removeTails(key);
      }
      let parts;
      try {
        parts = await partsOf(key, handle);
        const missing = size - total(parts);
        if (missing > 0 && missing < partBytes) {
          // The size was not known, so the last part waited as a tail.
          const last = tailKey(key, parts.length + 1);
          const tail = await readAll(client.file(last)).catch(() => null);
          if (tail?.byteLength === missing) {
            await writePart(target, parts.length + 1, tail);
            parts = await partsOf(key, handle);
          }
        }
        if (size === 0) {
          await send("DELETE", key, { uploadId: handle });
          await send("PUT", key, {}, new Uint8Array());
          return;
        }
        if (total(parts) !== size) throw new IncompleteFileError(target.fileId);
        const list = parts
          .map(
            ({ number, etag }) =>
              `<Part><PartNumber>${number}</PartNumber><ETag>${etag}</ETag></Part>`,
          )
          .join("");
        const body = `<CompleteMultipartUpload xmlns="http://s3.amazonaws.com/doc/2006-03-01/">${list}</CompleteMultipartUpload>`;
        await send("POST", key, { uploadId: handle }, body, { "content-type": "application/xml" });
        await removeTails(key);
      } catch (error) {
        // Finished before, and the answer was lost.
        if (error instanceof S3Error && (await sizeOf(key)) === size) return;
        throw error;
      }
    },

    async discard(target) {
      const key = keyOf(target.fileId);
      if (target.handle !== null)
        await send("DELETE", key, { uploadId: target.handle }).catch((error: unknown) => {
          if (!(error instanceof S3Error && error.status === 404)) throw error;
        });
      await removeTails(key);
    },

    async read(fileId) {
      const key = keyOf(fileId);
      const size = await sizeOf(key);
      if (size === null) return null;
      // A range of nothing is an error for S3.
      return size === 0 ? new Blob([]) : client.file(key).slice(0, size);
    },
    put: async (fileId, bytes, contentType = "application/octet-stream") => {
      await send("PUT", keyOf(fileId), {}, bytes, { "content-type": contentType });
    },
    remove: async (fileId) => {
      await removeKey(keyOf(fileId));
    },

    direct: {
      parts: (size) => {
        const partSize = partSizeOf(size);
        return { size: partSize, count: Math.max(1, Math.ceil(size / partSize)) };
      },
      sign: ({ fileId, handle }, part, expiresInSeconds) =>
        sign(
          "PUT",
          keyOf(fileId),
          { partNumber: String(part.number), uploadId: handle ?? "" },
          expiresInSeconds,
          part.size,
        ),
      received: ({ fileId, handle }, range) => partsOf(keyOf(fileId), handle ?? "", range),
    },

    signedUrl(fileId, { expiresInSeconds, name, contentType = UNKNOWN_TYPE, as = "download" }) {
      // Always said: what is kept with the file could have come from who sent it.
      const isShown = as === "show" && fileKind(contentType) !== "file";
      const query = {
        "response-content-type": contentType,
        "response-content-disposition": contentDisposition(isShown ? "inline" : "attachment", name),
      };
      return sign("GET", keyOf(fileId), query, expiresInSeconds);
    },
  };
}

/** The storage refused or could not be reached. Says the operation and the code, never an address or a key. */
export class S3Error extends Error {
  override name = "S3Error";
  constructor(
    method: string,
    readonly status: number,
    readonly code: string | null,
  ) {
    super(`storage answered ${status} (${code ?? "no code"}) to ${method}`);
  }
}

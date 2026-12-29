// Storage helpers for generated media. The interface is the `put`/`read` part of kit-upload's `FileStore`, so a
// `createMemoryFileStore()` or S3/Postgres file store from @tropicalhub/kit-upload works without an extra adapter.

export interface MediaFileStore {
  put(fileId: string, bytes: Uint8Array, contentType?: string): Promise<void>;
  read(fileId: string): Promise<Blob | null>;
}

export interface StoredMedia {
  fileId: string;
  bytes: number;
  contentType: string;
}

export interface ReadMedia extends StoredMedia {
  data: Uint8Array;
}

export async function saveMedia(
  store: MediaFileStore,
  fileId: string,
  media: { bytes: Uint8Array; contentType: string },
): Promise<StoredMedia> {
  if (typeof fileId !== "string" || fileId.trim() === "")
    throw new TypeError("saveMedia: fileId must not be empty");
  if (!(media.bytes instanceof Uint8Array))
    throw new TypeError("saveMedia: bytes must be a Uint8Array");
  if (typeof media.contentType !== "string" || media.contentType.trim() === "")
    throw new TypeError("saveMedia: contentType must not be empty");
  await store.put(fileId, media.bytes, media.contentType);
  return { fileId, bytes: media.bytes.byteLength, contentType: media.contentType };
}

export async function readMedia(store: MediaFileStore, fileId: string): Promise<ReadMedia | null> {
  const blob = await store.read(fileId);
  if (!blob) return null;
  const data = new Uint8Array(await blob.arrayBuffer());
  return {
    fileId,
    bytes: data.byteLength,
    contentType: blob.type || "application/octet-stream",
    data,
  };
}

// Files in a folder of this machine, or of a disk that every instance mounts.
import { constants } from "node:fs";
import { mkdir, open, rename, rm, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { assertFileId, type FileStore, IncompleteFileError } from "./types.ts";

const SYNC_EVERY_BYTES = 16 * 1024 * 1024;

const isMissing = (error: unknown) => (error as { code?: string }).code === "ENOENT";
const sizeOf = (path: string): Promise<number | null> =>
  stat(path).then(
    (info) => info.size,
    (error: unknown) => {
      if (isMissing(error)) return null;
      throw error;
    },
  );

async function flush(path: string): Promise<void> {
  const handle = await open(path, "r");
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

/** `dir` gets two folders: `files`, with what is whole, and `arriving`. */
export function createFolderFileStore(dir: string): FileStore {
  // Both on the same disk: a file becomes whole by changing its name, which happens entirely or not at all.
  const arrivingPath = (fileId: string) => {
    assertFileId(fileId);
    return join(dir, "arriving", fileId);
  };
  const finalPath = (fileId: string) => {
    assertFileId(fileId);
    // Spread out: one folder with every file would be slow to open.
    return join(dir, "files", fileId.slice(0, 2), fileId);
  };

  async function place(from: string, to: string): Promise<void> {
    await mkdir(dirname(to), { recursive: true });
    await rename(from, to);
    // The new name is only safe from a power cut when the folder is too.
    await flush(dirname(to));
  }

  async function put(fileId: string, bytes: Uint8Array): Promise<void> {
    const from = `${arrivingPath(fileId)}.${crypto.randomUUID()}`;
    await mkdir(dirname(from), { recursive: true });
    await Bun.write(from, bytes);
    await flush(from);
    await place(from, finalPath(fileId));
  }

  return {
    async begin({ fileId }) {
      // Nothing on the disk before the first byte: the process could end before the upload is written down.
      assertFileId(fileId);
      return null;
    },
    async append({ fileId }, offset, chunks, onSaved) {
      const path = arrivingPath(fileId);
      if (offset === 0) await mkdir(dirname(path), { recursive: true });
      const flags = offset === 0 ? constants.O_RDWR | constants.O_CREAT : constants.O_RDWR;
      const file = await open(path, flags).catch((error: unknown) => {
        throw isMissing(error) ? new IncompleteFileError(fileId) : error;
      });
      try {
        if ((await file.stat()).size < offset) throw new IncompleteFileError(fileId);
        let position = offset;
        let saved = offset;
        for await (const chunk of chunks) {
          let written = 0;
          while (written < chunk.byteLength) {
            const { bytesWritten } = await file.write(
              chunk,
              written,
              chunk.byteLength - written,
              position,
            );
            written += bytesWritten;
            position += bytesWritten;
          }
          if (position - saved < SYNC_EVERY_BYTES) continue;
          // Only what reached the disk is announced as kept.
          await file.datasync();
          saved = position;
          onSaved?.(position);
        }
        await file.datasync();
        return position;
      } finally {
        await file.close();
      }
    },
    async finish({ fileId, size }) {
      const from = arrivingPath(fileId);
      const arrived = await sizeOf(from);
      if (arrived === null) {
        if ((await sizeOf(finalPath(fileId))) === size) return;
        if (size === 0) return put(fileId, new Uint8Array());
        throw new IncompleteFileError(fileId);
      }
      if (arrived < size) throw new IncompleteFileError(fileId);
      if (arrived > size) {
        const file = await open(from, "r+");
        await file.truncate(size);
        await file.close();
      }
      await place(from, finalPath(fileId));
    },
    discard: ({ fileId }) => rm(arrivingPath(fileId), { force: true }),
    async read(fileId) {
      const file = Bun.file(finalPath(fileId));
      return (await file.exists()) ? file : null;
    },
    put,
    remove: (fileId) => rm(finalPath(fileId), { force: true }),
  };
}

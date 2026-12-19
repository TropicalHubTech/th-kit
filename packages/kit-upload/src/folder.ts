// Files in a folder of this machine, or of a disk that every instance mounts.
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
  }

  return {
    async begin({ fileId }) {
      const path = arrivingPath(fileId);
      await mkdir(dirname(path), { recursive: true });
      await (await open(path, "w")).close();
      return null;
    },
    async append({ fileId }, offset, chunks, onSaved) {
      const file = await open(arrivingPath(fileId), "r+").catch((error: unknown) => {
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
    async put(fileId, bytes) {
      const from = `${arrivingPath(fileId)}.${crypto.randomUUID()}`;
      await mkdir(dirname(from), { recursive: true });
      await Bun.write(from, bytes);
      await place(from, finalPath(fileId));
    },
    remove: (fileId) => rm(finalPath(fileId), { force: true }),
  };
}

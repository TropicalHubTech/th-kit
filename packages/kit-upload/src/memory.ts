import {
  assertFileId,
  type FileStore,
  IncompleteFileError,
  type UploadRecord,
  type UploadStore,
} from "./types.ts";

/** The fake upload store: the same rules as Postgres, in memory. */
export function createMemoryUploadStore(): UploadStore {
  type Row = { record: UploadRecord; token: string | null; until: number };
  const rows = new Map<string, Row>();
  const copy = (record: UploadRecord): UploadRecord => ({
    ...structuredClone(record),
    // JSON, as a database would keep it.
    input: JSON.parse(JSON.stringify(record.input ?? null)),
  });
  const held = (id: string, token: string) => {
    const row = rows.get(id);
    return row?.token === token ? row : null;
  };
  return {
    async create(record) {
      if (rows.has(record.id)) return false;
      rows.set(record.id, { record: copy(record), token: null, until: 0 });
      return true;
    },
    async find(id) {
      const row = rows.get(id);
      return row ? copy(row.record) : null;
    },
    async claim(id, token, now, until) {
      const row = rows.get(id);
      if (!row || row.record.status === "done") return null;
      if (row.token !== null && row.until > now.getTime()) return null;
      row.token = token;
      row.until = until.getTime();
      return copy(row.record);
    },
    async advance(id, token, { offset, leaseUntil, expiresAt }) {
      const row = held(id, token);
      if (!row) return false;
      row.record.offset = Math.max(row.record.offset, offset);
      row.record.expiresAt = expiresAt;
      row.until = leaseUntil.getTime();
      return true;
    },
    async release(id, token) {
      const row = held(id, token);
      if (row) row.token = null;
    },
    async finish(id, token, result, expiresAt) {
      const row = held(id, token);
      if (!row) return false;
      const kept = result === undefined ? null : JSON.parse(JSON.stringify(result));
      Object.assign(row.record, {
        status: "done",
        offset: row.record.size,
        result: kept,
        expiresAt,
      });
      row.token = null;
      return true;
    },
    async remove(id, token) {
      if (token !== undefined && !held(id, token)) return false;
      return rows.delete(id);
    },
    async usage(ownerId, now) {
      const mine = [...rows.values()].filter(
        ({ record }) =>
          record.ownerId === ownerId && record.status === "receiving" && record.expiresAt > now,
      );
      return { count: mine.length, bytes: mine.reduce((sum, { record }) => sum + record.size, 0) };
    },
    async expired(now, limit) {
      return [...rows.values()]
        .filter(
          (row) =>
            row.record.expiresAt <= now && (row.token === null || row.until <= now.getTime()),
        )
        .slice(0, limit)
        .map((row) => copy(row.record));
    },
  };
}

/** The fake file store. `files` has what is finished, for a test to look at. */
export function createMemoryFileStore(): FileStore & { files: Map<string, Uint8Array> } {
  const files = new Map<string, Uint8Array>();
  const arriving = new Map<string, Uint8Array>();
  return {
    files,
    async begin({ fileId }) {
      assertFileId(fileId);
      return null;
    },
    async append({ fileId }, offset, chunks, onSaved) {
      const before = arriving.get(fileId) ?? new Uint8Array();
      if (before.byteLength < offset) throw new IncompleteFileError(fileId);
      let kept = before.slice(0, offset);
      for await (const chunk of chunks) {
        const next = new Uint8Array(kept.byteLength + chunk.byteLength);
        next.set(kept);
        next.set(chunk, kept.byteLength);
        kept = next;
        arriving.set(fileId, kept);
        onSaved?.(kept.byteLength);
      }
      arriving.set(fileId, kept);
      return kept.byteLength;
    },
    async finish({ fileId, size }) {
      if (files.get(fileId)?.byteLength === size) return;
      const bytes = arriving.get(fileId) ?? new Uint8Array();
      if (bytes.byteLength < size) throw new IncompleteFileError(fileId);
      files.set(fileId, bytes.slice(0, size));
      arriving.delete(fileId);
    },
    async discard({ fileId }) {
      arriving.delete(fileId);
    },
    async read(fileId) {
      assertFileId(fileId);
      const bytes = files.get(fileId);
      return bytes ? new Blob([bytes as Uint8Array<ArrayBuffer>]) : null;
    },
    async put(fileId, bytes) {
      assertFileId(fileId);
      files.set(fileId, bytes.slice());
    },
    async remove(fileId) {
      assertFileId(fileId);
      files.delete(fileId);
    },
  };
}

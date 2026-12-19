// The Postgres store. Table: `sql/upload.sql` (shipped in the package, idempotent).
import type { SQL } from "bun";
import type { UploadRecord, UploadStore } from "./types.ts";

type Row = Record<string, unknown>;

const toRecord = (row: Row): UploadRecord => ({
  id: row.id as string,
  kind: row.kind as string,
  ownerId: row.owner_id as string,
  fileId: row.file_id as string,
  name: row.name as string,
  input: (row.input as { value: unknown }).value,
  size: Number(row.size),
  offset: Number(row.received),
  handle: row.handle as string | null,
  isDirect: row.is_direct as boolean,
  metadata: row.metadata as string,
  status: row.status as UploadRecord["status"],
  result: (row.result as { value: unknown } | null)?.value ?? null,
  expiresAt: new Date(row.expires_at as string),
});
// Inside an object: a bare string or null would not come back from jsonb as it went.
const wrap = (value: unknown) => JSON.stringify({ value: value ?? null });

export function createPostgresUploadStore(sql: SQL): UploadStore {
  return {
    async create(record) {
      const rows = await sql`INSERT INTO kit_uploads
          (id, kind, owner_id, file_id, name, input, size, received, handle, is_direct, metadata, expires_at)
        VALUES (${record.id}, ${record.kind}, ${record.ownerId}, ${record.fileId}, ${record.name},
          ${wrap(record.input)}::text::jsonb, ${record.size}, ${record.offset}, ${record.handle}, ${record.isDirect},
          ${record.metadata}, ${record.expiresAt})
        ON CONFLICT (id) DO NOTHING RETURNING id`;
      return rows.length > 0;
    },
    async find(id) {
      const [row] = (await sql`SELECT * FROM kit_uploads WHERE id = ${id}`) as Row[];
      return row ? toRecord(row) : null;
    },
    async claim(id, token, now, until) {
      const [row] = (await sql`UPDATE kit_uploads SET lease_token = ${token}, lease_until = ${until}
        WHERE id = ${id} AND status = 'receiving' AND (lease_token IS NULL OR lease_until <= ${now})
        RETURNING *`) as Row[];
      return row ? toRecord(row) : null;
    },
    async advance(id, token, { offset, leaseUntil, expiresAt }) {
      const rows =
        await sql`UPDATE kit_uploads SET received = greatest(received, ${offset}::bigint),
          lease_until = ${leaseUntil}, expires_at = ${expiresAt}
        WHERE id = ${id} AND lease_token = ${token} RETURNING id`;
      return rows.length > 0;
    },
    async release(id, token) {
      await sql`UPDATE kit_uploads SET lease_token = NULL, lease_until = NULL
        WHERE id = ${id} AND lease_token = ${token}`;
    },
    async finish(id, token, result, expiresAt) {
      const rows =
        await sql`UPDATE kit_uploads SET status = 'done', received = size, result = ${wrap(result)}::text::jsonb,
          expires_at = ${expiresAt}, lease_token = NULL, lease_until = NULL
        WHERE id = ${id} AND lease_token = ${token} RETURNING id`;
      return rows.length > 0;
    },
    async remove(id, token) {
      const rows = await sql`DELETE FROM kit_uploads
        WHERE id = ${id} AND (${token ?? null}::uuid IS NULL OR lease_token = ${token ?? null}::uuid) RETURNING id`;
      return rows.length > 0;
    },
    async usage(ownerId, now) {
      const [row] = (await sql`SELECT count(*)::int AS count, coalesce(sum(size), 0)::text AS bytes
        FROM kit_uploads WHERE owner_id = ${ownerId} AND status = 'receiving' AND expires_at > ${now}`) as Row[];
      return { count: Number(row?.count), bytes: Number(row?.bytes) };
    },
    async expired(now, limit) {
      const rows = (await sql`SELECT * FROM kit_uploads
        WHERE expires_at <= ${now} AND (lease_token IS NULL OR lease_until <= ${now})
        ORDER BY expires_at LIMIT ${limit}`) as Row[];
      return rows.map(toRecord);
    },
  };
}

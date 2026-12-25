// The Postgres repository of drafts. Table: `sql/drafts.sql` (shipped in the package, idempotent).
import type { SQL } from "bun";
import { DRAFT_LIFETIME_DAYS, type Draft, type FieldValues } from "./protocol.ts";
import type { DraftRepository, DraftRepositoryOptions } from "./repository.ts";

type Row = Record<string, unknown>;

const COLUMNS = "key, form_values, base_values, saved_at";

const toDraft = (row: Row): Draft => ({
  key: row.key as string,
  values: row.form_values as FieldValues,
  base: (row.base_values as FieldValues | null) ?? null,
  savedAt: new Date(row.saved_at as string).toISOString(),
});

/**
 * `value` as JSON text that `jsonb` accepts. Postgres refuses a NUL and half of a surrogate pair (an emoji cut in the middle), which
 * `JSON.stringify` writes as escapes: each becomes the replacement character. Refusing would keep the draft, and every one after it
 * in the browser's queue, from ever reaching the account.
 */
const toJsonbText = (value: unknown): string =>
  JSON.stringify(value).replace(/\\(?:u(?:0000|d[89a-f][0-9a-f]{2})|.)/g, (escape) =>
    /^\\u(?:0000|d)/.test(escape) ? "\\ufffd" : escape,
  );

export interface PostgresDraftRepositoryOptions extends DraftRepositoryOptions {
  /** The table, when it is yours: `owner_id`, `key`, `form_values`, `base_values`, `saved_at`, `expires_at`. Default `kit_drafts`. */
  table?: string;
}

export function createPostgresDraftRepository(
  sql: SQL,
  options: PostgresDraftRepositoryOptions = {},
): DraftRepository {
  const table = options.table ?? "kit_drafts";
  if (!/^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)?$/.test(table))
    throw new TypeError(
      `createPostgresDraftRepository: "${table}" is not a table name. Write letters, digits and underscores, with a schema before a dot if you need one.`,
    );
  const lifetimeDays = options.lifetimeDays ?? DRAFT_LIFETIME_DAYS;
  if (!Number.isInteger(lifetimeDays) || lifetimeDays < 1)
    throw new TypeError(
      "createPostgresDraftRepository: lifetimeDays is a whole number of days, 1 or more.",
    );
  const from = sql.unsafe(table);
  // Inside text first: a bare string or null would not come back from jsonb as it went.
  const json = (value: unknown) => (value === null ? null : toJsonbText(value));

  const repository: DraftRepository = {
    async list(ownerId) {
      const rows = (await sql`SELECT ${sql.unsafe(COLUMNS)} FROM ${from}
        WHERE owner_id = ${ownerId} AND expires_at > now() ORDER BY saved_at DESC`) as Row[];
      return rows.map(toDraft);
    },

    async find(ownerId, key) {
      const [row] = (await sql`SELECT ${sql.unsafe(COLUMNS)} FROM ${from}
        WHERE owner_id = ${ownerId} AND key = ${key} AND expires_at > now()`) as Row[];
      return row ? toDraft(row) : null;
    },

    async put(ownerId, key, input) {
      const [row] = (await sql`INSERT INTO ${from} AS kept
          (owner_id, key, form_values, base_values, saved_at, expires_at)
        VALUES (${ownerId}, ${key}, ${json(input.values)}::text::jsonb, ${json(input.base)}::text::jsonb,
          LEAST(${input.savedAt}::timestamptz, now()), now() + make_interval(days => ${lifetimeDays}::int))
        ON CONFLICT (owner_id, key) DO UPDATE
          SET form_values = excluded.form_values, base_values = excluded.base_values,
            saved_at = excluded.saved_at, expires_at = excluded.expires_at
          WHERE kept.saved_at <= excluded.saved_at OR kept.expires_at <= now()
        RETURNING ${sql.unsafe(COLUMNS)}`) as Row[];
      if (row) return toDraft(row);
      const kept = await repository.find(ownerId, key);
      if (!kept) throw new Error("draft vanished while it was written");
      return kept;
    },

    async remove(ownerId, key) {
      const rows = await sql`DELETE FROM ${from} WHERE owner_id = ${ownerId} AND key = ${key}
        RETURNING key`;
      return rows.length > 0;
    },

    async purge() {
      const rows = await sql`DELETE FROM ${from} WHERE expires_at <= now() RETURNING key`;
      return rows.length;
    },
  };
  return repository;
}

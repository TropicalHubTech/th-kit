import { DRAFT_LIFETIME_DAYS, type Draft } from "./protocol.ts";
import type { DraftRepository, DraftRepositoryOptions } from "./repository.ts";

const DAY_MS = 86_400_000;

export interface MemoryDraftRepository extends DraftRepository {
  /** Makes the draft past its time, as if its days had gone by. */
  expire(ownerId: string, key: string): void;
}

/** The repository of a test, with the rules of the real ones. `now` is the clock the tests move. */
export function createMemoryDraftRepository(
  options: DraftRepositoryOptions & { now?: () => number } = {},
): MemoryDraftRepository {
  const lifetimeMs = (options.lifetimeDays ?? DRAFT_LIFETIME_DAYS) * DAY_MS;
  const now = options.now ?? Date.now;
  const rows = new Map<string, { draft: Draft; expiresAt: number }>();
  const idOf = (ownerId: string, key: string) => JSON.stringify([ownerId, key]);
  const alive = (ownerId: string, key: string) => {
    const row = rows.get(idOf(ownerId, key));
    return row && row.expiresAt > now() ? row : null;
  };
  return {
    expire(ownerId, key) {
      const row = rows.get(idOf(ownerId, key));
      if (row) row.expiresAt = now();
    },
    async list(ownerId) {
      return [...rows.entries()]
        .filter(
          ([id, row]) => id.startsWith(`[${JSON.stringify(ownerId)},`) && row.expiresAt > now(),
        )
        .map(([, row]) => structuredClone(row.draft))
        .toSorted((one, other) => Date.parse(other.savedAt) - Date.parse(one.savedAt));
    },
    async find(ownerId, key) {
      const row = alive(ownerId, key);
      return row ? structuredClone(row.draft) : null;
    },
    async put(ownerId, key, input) {
      const savedAt = new Date(Math.min(Date.parse(input.savedAt), now())).toISOString();
      const known = alive(ownerId, key);
      if (known && Date.parse(known.draft.savedAt) > Date.parse(savedAt))
        return structuredClone(known.draft);
      const draft: Draft = structuredClone({
        key,
        values: input.values,
        base: input.base,
        savedAt,
      });
      rows.set(idOf(ownerId, key), { draft, expiresAt: now() + lifetimeMs });
      return structuredClone(draft);
    },
    async remove(ownerId, key) {
      return rows.delete(idOf(ownerId, key));
    },
    async purge() {
      let count = 0;
      for (const [id, row] of rows)
        if (row.expiresAt <= now()) {
          rows.delete(id);
          count += 1;
        }
      return count;
    },
  };
}

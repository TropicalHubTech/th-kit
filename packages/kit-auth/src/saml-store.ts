// The sign-ins under way: each one is answered once, by the browser that started it.

export interface SamlRequestRecord {
  /** The id of the request sent to the identity provider; its signed answer names it. */
  id: string;
  /** Hash of the token only the browser that started has. */
  browserHash: string;
  /** Path of the application to open after signing in. */
  returnTo: string;
  createdAt: Date;
  expiresAt: Date;
  /** Set once, by the one answer that spends it. */
  spentAt: Date | null;
}

/** Persistence of sign-ins under way. `runSamlStoreConformance` proves a store of your own. */
export interface SamlRequestStore {
  insert(record: SamlRequestRecord): Promise<void>;
  find(id: string): Promise<SamlRequestRecord | null>;
  /** True for exactly one caller, and only while the request is neither spent nor expired. Atomic. */
  spend(id: string, at: Date): Promise<boolean>;
  /** Removes the requests that expired before `before`. Called as new sign-ins start. */
  purge(before: Date): Promise<void>;
}

/** The in-memory store: tests and local development. */
export function createMemorySamlStore(): SamlRequestStore {
  const records = new Map<string, SamlRequestRecord>();
  return {
    async insert(record) {
      records.set(record.id, { ...record });
    },
    async find(id) {
      const record = records.get(id);
      return record ? { ...record } : null;
    },
    async spend(id, at) {
      const record = records.get(id);
      if (!record || record.spentAt || record.expiresAt <= at) return false;
      record.spentAt = at;
      return true;
    },
    async purge(before) {
      for (const [id, record] of records) if (record.expiresAt < before) records.delete(id);
    },
  };
}

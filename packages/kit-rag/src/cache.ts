/** Where embeddings are cached by text and model hash. `createMemoryEmbeddingCache` is the one in the box. */
export interface EmbeddingCache {
  get(key: string): Promise<readonly number[] | null> | readonly number[] | null;
  set(key: string, vector: readonly number[]): Promise<void> | void;
}

export interface MemoryEmbeddingCache extends EmbeddingCache {
  readonly size: number;
  clear(): void;
}

const DEFAULT_ENTRIES = 1000;

/** Small LRU cache in one process, for tests and single-process apps. Keys are the SHA-256 of model and text. */
export function createMemoryEmbeddingCache(
  options: { maxEntries?: number } = {},
): MemoryEmbeddingCache {
  const maxEntries = options.maxEntries ?? DEFAULT_ENTRIES;
  if (!Number.isInteger(maxEntries) || maxEntries < 1)
    throw new TypeError("embedding cache: maxEntries must be a whole number, 1 or more");
  const entries = new Map<string, number[]>();
  const store: MemoryEmbeddingCache = {
    get size() {
      return entries.size;
    },
    clear() {
      entries.clear();
    },
    get(key) {
      const vector = entries.get(key);
      if (!vector) return null;
      entries.delete(key);
      entries.set(key, vector);
      return [...vector];
    },
    set(key, vector) {
      if (entries.has(key)) entries.delete(key);
      entries.set(key, [...vector]);
      while (entries.size > maxEntries) {
        const oldest = entries.keys().next().value;
        if (oldest === undefined) break;
        entries.delete(oldest);
      }
    },
  };
  return store;
}

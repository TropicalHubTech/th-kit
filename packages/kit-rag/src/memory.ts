import {
  checkDocumentId,
  checkScope,
  checkSearchOptions,
  checkVector,
  cloneChunk,
  cloneMatch,
  cosineSimilarity,
  type IndexedChunk,
  type RagMatch,
  type VectorStore,
} from "./store.ts";

/** In-memory vector store for tests and development: same scope isolation and cosine search as Postgres. */
export function createMemoryVectorStore(): VectorStore {
  const scopes = new Map<string, Map<string, Map<string, IndexedChunk>>>();

  return {
    async replaceDocument(scope, documentId, chunks) {
      checkScope(scope);
      checkDocumentId(documentId);
      const documents = scopes.get(scope) ?? new Map<string, Map<string, IndexedChunk>>();
      scopes.set(scope, documents);
      if (chunks.length === 0) {
        documents.delete(documentId);
        return 0;
      }
      const map = new Map<string, IndexedChunk>();
      for (const chunk of chunks) {
        if (chunk.documentId !== documentId)
          throw new TypeError(
            `vector store: chunk "${chunk.id}" belongs to "${chunk.documentId}", not "${documentId}"`,
          );
        if (map.has(chunk.id))
          throw new TypeError(`vector store: chunk "${chunk.id}" is declared twice`);
        checkVector(chunk.vector, `vector store: chunk "${chunk.id}"`);
        map.set(chunk.id, cloneChunk(chunk));
      }
      documents.set(documentId, map);
      return map.size;
    },

    async removeDocument(scope, documentId) {
      checkScope(scope);
      checkDocumentId(documentId);
      const documents = scopes.get(scope);
      const previous = documents?.get(documentId);
      if (!documents || !previous) return 0;
      documents.delete(documentId);
      return previous.size;
    },

    async search(scope, vector, options) {
      checkScope(scope);
      checkVector(vector, "vector store search");
      const { limit, minScore } = checkSearchOptions(options);
      const documents = scopes.get(scope);
      if (!documents) return [];
      const queryNorm = vector.reduce((sum, value) => sum + value * value, 0);
      if (queryNorm === 0) return [];
      const matches: RagMatch[] = [];
      for (const chunks of documents.values()) {
        for (const chunk of chunks.values()) {
          const score = cosineSimilarity(vector, chunk.vector);
          if (score === null || score < minScore) continue;
          matches.push(
            cloneMatch({
              id: chunk.id,
              documentId: chunk.documentId,
              index: chunk.index,
              text: chunk.text,
              ...(chunk.metadata ? { metadata: { ...chunk.metadata } } : {}),
              score,
            }),
          );
        }
      }
      return matches
        .toSorted((a, b) => b.score - a.score || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
        .slice(0, limit);
    },
  };
}

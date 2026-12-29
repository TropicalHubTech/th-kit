import type { RagChunk, RagMetadata } from "./chunk.ts";

export interface IndexedChunk extends RagChunk {
  vector: number[];
}

export interface RagMatch extends RagChunk {
  /** Cosine similarity, from -1 to 1. Higher is closer. */
  score: number;
}

export interface VectorSearchOptions {
  /** Most results to return. Default 5, 1 to 100. */
  limit?: number;
  /** Drop matches below this cosine similarity. Default 0. */
  minScore?: number;
}

/**
 * Where vectors live. Every method carries a `scope` (tenant, account, document collection) chosen by the application;
 * search never crosses scopes. `replaceDocument` removes the previous chunks of one document and writes the new ones, so
 * re-indexing a document is one step.
 */
export interface VectorStore {
  replaceDocument(
    scope: string,
    documentId: string,
    chunks: readonly IndexedChunk[],
  ): Promise<number>;
  removeDocument(scope: string, documentId: string): Promise<number>;
  search(
    scope: string,
    vector: readonly number[],
    options?: VectorSearchOptions,
  ): Promise<RagMatch[]>;
}

export const checkVector = (vector: readonly number[], what: string): void => {
  if (!Array.isArray(vector) || vector.length === 0)
    throw new TypeError(`${what}: vector must not be empty`);
  for (const value of vector)
    if (typeof value !== "number" || !Number.isFinite(value))
      throw new TypeError(`${what}: vector has a non-finite number`);
};

export const checkScope = (scope: string): void => {
  if (typeof scope !== "string" || scope.trim() === "")
    throw new TypeError("rag: scope must not be empty");
};

export const checkDocumentId = (documentId: string): void => {
  if (typeof documentId !== "string" || documentId.trim() === "")
    throw new TypeError("rag: documentId must not be empty");
};

export const checkSearchOptions = (
  options: VectorSearchOptions = {},
): Required<VectorSearchOptions> => {
  const limit = options.limit ?? 5;
  const minScore = options.minScore ?? 0;
  if (!Number.isInteger(limit) || limit < 1 || limit > 100)
    throw new TypeError("rag search: limit must be a whole number from 1 to 100");
  if (!Number.isFinite(minScore))
    throw new TypeError("rag search: minScore must be a finite number");
  return { limit, minScore };
};

export const cosineSimilarity = (
  left: readonly number[],
  right: readonly number[],
): number | null => {
  if (left.length === 0 || left.length !== right.length) return null;
  let dot = 0;
  let leftNorm = 0;
  let rightNorm = 0;
  for (let index = 0; index < left.length; index += 1) {
    const a = left[index] as number;
    const b = right[index] as number;
    dot += a * b;
    leftNorm += a * a;
    rightNorm += b * b;
  }
  if (leftNorm === 0 || rightNorm === 0) return null;
  return dot / Math.sqrt(leftNorm * rightNorm);
};

export const cloneChunk = (chunk: IndexedChunk): IndexedChunk => ({
  id: chunk.id,
  documentId: chunk.documentId,
  index: chunk.index,
  text: chunk.text,
  ...(chunk.metadata ? { metadata: { ...chunk.metadata } } : {}),
  vector: [...chunk.vector],
});

export const cloneMatch = (match: RagMatch): RagMatch => ({
  id: match.id,
  documentId: match.documentId,
  index: match.index,
  text: match.text,
  ...(match.metadata ? { metadata: { ...match.metadata } } : {}),
  score: match.score,
});

export const metadataOf = (value: unknown): RagMetadata | undefined => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  const metadata: RagMetadata = {};
  for (const [key, entry] of Object.entries(value)) {
    if (
      typeof entry === "string" ||
      typeof entry === "boolean" ||
      entry === null ||
      (typeof entry === "number" && Number.isFinite(entry))
    )
      metadata[key] = entry;
  }
  return Object.keys(metadata).length > 0 ? metadata : undefined;
};

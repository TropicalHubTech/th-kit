// Postgres vector store of @tropicalhub/kit-rag. Tables: `sql/rag.sql` (shipped in the package, idempotent). Vectors are
// double precision[] and cosine similarity is computed in SQL, so plain Postgres works without the pgvector extension.
import type { SQL } from "bun";
import type { RagMetadata } from "./chunk.ts";
import {
  checkDocumentId,
  checkScope,
  checkSearchOptions,
  checkVector,
  metadataOf,
  type RagMatch,
  type VectorStore,
} from "./store.ts";

type Row = Record<string, unknown>;

const arrayLiteral = (vector: readonly number[]): string => `{${vector.join(",")}}`;
const normOf = (vector: readonly number[]): number =>
  Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0));

const toJsonbText = (value: unknown): string =>
  JSON.stringify(value).replace(/\\(?:u(?:0000|d[89a-f][0-9a-f]{2})|.)/g, (escape) =>
    /^\\u(?:0000|d)/.test(escape) ? "\\ufffd" : escape,
  );

const jsonValue = (value: unknown): unknown => {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return value;
  }
};

export function createPostgresVectorStore(sql: SQL): VectorStore {
  return {
    async replaceDocument(scope, documentId, chunks) {
      checkScope(scope);
      checkDocumentId(documentId);
      for (const chunk of chunks) {
        if (chunk.documentId !== documentId)
          throw new TypeError(
            `vector store: chunk "${chunk.id}" belongs to "${chunk.documentId}", not "${documentId}"`,
          );
        checkVector(chunk.vector, `vector store: chunk "${chunk.id}"`);
      }
      if (new Set(chunks.map((chunk) => chunk.id)).size !== chunks.length)
        throw new TypeError("vector store: chunk ids in one document must be unique");
      await sql.begin(async (tx) => {
        await tx.unsafe("DELETE FROM kit_rag_chunks WHERE scope = $1 AND document_id = $2", [
          scope,
          documentId,
        ]);
        for (const chunk of chunks) {
          await tx.unsafe(
            `INSERT INTO kit_rag_chunks
              (scope, chunk_id, document_id, chunk_index, text, metadata, embedding, norm)
             VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::double precision[], $8)`,
            [
              scope,
              chunk.id,
              chunk.documentId,
              chunk.index,
              chunk.text,
              chunk.metadata === undefined ? null : toJsonbText(chunk.metadata),
              arrayLiteral(chunk.vector),
              normOf(chunk.vector),
            ],
          );
        }
      });
      return chunks.length;
    },

    async removeDocument(scope, documentId) {
      checkScope(scope);
      checkDocumentId(documentId);
      const rows = (await sql.unsafe(
        "DELETE FROM kit_rag_chunks WHERE scope = $1 AND document_id = $2 RETURNING chunk_id",
        [scope, documentId],
      )) as Row[];
      return rows.length;
    },

    async search(scope, vector, options) {
      checkScope(scope);
      checkVector(vector, "vector store search");
      const { limit, minScore } = checkSearchOptions(options);
      const queryNorm = normOf(vector);
      if (queryNorm === 0) return [];
      const rows = (await sql.unsafe(
        `SELECT chunk_id, document_id, chunk_index, text, metadata, score FROM (
           SELECT chunk_id, document_id, chunk_index, text, metadata,
             CASE WHEN array_length(embedding, 1) = $4 THEN
               (SELECT coalesce(sum(a * b), 0) FROM unnest(embedding, $2::double precision[]) AS pair(a, b))
                 / (norm * $3)
             ELSE NULL END AS score
           FROM kit_rag_chunks
           WHERE scope = $1 AND norm > 0
         ) scored
         WHERE score IS NOT NULL AND score >= $5
         ORDER BY score DESC, chunk_id ASC
         LIMIT $6`,
        [scope, arrayLiteral(vector), queryNorm, vector.length, minScore, limit],
      )) as Row[];
      return rows.map((row): RagMatch => {
        const metadata = metadataOf(jsonValue(row.metadata));
        return {
          id: row.chunk_id as string,
          documentId: row.document_id as string,
          index: Number(row.chunk_index),
          text: row.text as string,
          ...(metadata ? { metadata: metadata as RagMetadata } : {}),
          score: Number(row.score),
        };
      });
    },
  };
}

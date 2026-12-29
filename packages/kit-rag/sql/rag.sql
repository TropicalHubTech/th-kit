-- Tables of @tropicalhub/kit-rag. Idempotent: run once, or inside your own migrations. Vectors live in a double precision[]
-- column and cosine similarity is computed with unnest, so plain Postgres works without an extension. Every row belongs to
-- one scope (tenant/collection); search never crosses scopes. `norm` caches the vector length for the dot product.
CREATE TABLE IF NOT EXISTS kit_rag_chunks (
  scope text NOT NULL,
  chunk_id text NOT NULL,
  document_id text NOT NULL,
  chunk_index integer NOT NULL CHECK (chunk_index >= 0),
  text text NOT NULL,
  metadata jsonb,
  embedding double precision[] NOT NULL,
  norm double precision NOT NULL CHECK (norm >= 0),
  PRIMARY KEY (scope, chunk_id)
);
CREATE INDEX IF NOT EXISTS kit_rag_chunks_scope_document_idx
  ON kit_rag_chunks (scope, document_id);

---
name: tropicalhub-kit-rag
description: Builds retrieval-augmented generation with @tropicalhub/kit-rag. Use when code imports "@tropicalhub/kit-rag", or the user asks for document chunking, embeddings, semantic search, a knowledge base for an AI assistant, cosine similarity in memory or Postgres, a similarity_search tool for kit-ai/kit-tools, or a knowledge-base screen with React/Next.js hooks. Covers createRag, chunkText, chunkDocument, createOpenAiEmbeddingProvider, createFakeEmbeddingProvider, createMemoryEmbeddingCache, createMemoryVectorStore, createPostgresVectorStore, createRagServer, createRagClient, RagProvider, useRagSearch, useRagIndex, createFakeRagClient and runVectorStoreConformance.
---

# @tropicalhub/kit-rag

Retrieval for an AI assistant: chunk documents, embed with batching/cache, store vectors in memory or Postgres and search by cosine similarity. Server-side tool for agents plus an optional knowledge-base web surface (routes, headless client, React/Next hooks). How the screen looks stays with `th-ui-screens` and the project's design system.

## Mental model

- **`createRag({ provider, store, model?, batchSize?, chunk?, cache? })`** is the index: `index(scope, documents)` chunks -> dedups -> cache -> batches to provider -> `replaceDocument` per document; `search(scope, query, { limit?, minScore?, signal? })`; `remove(scope, documentId)`.
- **Scope is the tenant boundary:** always passed by the app; `similaritySearchTool` takes `scope: (context) => string` from the session, never from model input.
- **Provider:** `createOpenAiEmbeddingProvider({ apiKey, defaultModel, url?, dimensions?, timeoutMs?, fetch? })` for OpenAI/gateway; `createFakeEmbeddingProvider()` deterministic for tests (records `calls`, `failNext`).
- **Store:** `createMemoryVectorStore()` for tests; `createPostgresVectorStore(sql)` with `sql/rag.sql` (plain Postgres, vectors as `double precision[]`, cosine in SQL).
- **Both ends:** `createRagServer` JSON endpoint (`index`/`search`/`remove`) with `authenticate -> { scope }`; `createRagClient`; `RagProvider`/`useRagSearch`/`useRagIndex` (Next-compatible with `"use client"`).

## Setup

```ts
// server/rag.ts
import { createRag, similaritySearchTool } from "@tropicalhub/kit-rag";
import { createPostgresVectorStore } from "@tropicalhub/kit-rag/postgres";
import { createRagServer } from "@tropicalhub/kit-rag/server";

export const rag = createRag({
  provider: createOpenAiEmbeddingProvider({
    apiKey: process.env.OPENAI_API_KEY ?? "",
    defaultModel: "text-embedding-3-small",
  }),
  store: createPostgresVectorStore(sql),
});

export const searchTool = similaritySearchTool(rag, {
  scope: (context) => context.principal ?? "",
});

export const ragServer = createRagServer({
  rag,
  authenticate: (request) => {
    const session = sessionOf(request);
    return session ? { scope: session.accountId } : null;
  },
});
```

Next.js route handler (`app/api/rag/route.ts`): `export async function POST(request: Request) { return (await ragServer.fetch(request)) ?? new Response(null, { status: 404 }); }`.

Client and React/Next.js screen (client component):

```ts
// lib/rag-client.ts
import { createRagClient } from "@tropicalhub/kit-rag/client";
export const ragClient = createRagClient({
  url: "/api/rag",
  headers: () => ({ authorization: `Bearer ${token}` }),
});
```

```tsx
"use client";
import { RagProvider, useRagSearch, useRagIndex } from "@tropicalhub/kit-rag/react";

export function KnowledgeBase() {
  const search = useRagSearch(); // matches, isSearching, error, search(query, opts), clear()
  const index = useRagIndex(); // isIndexing, error, lastResult, index(documents), remove(id)
  return null; // draw with the project's primitives and tokens
}
```

## Tests

`createFakeEmbeddingProvider()` + `createMemoryVectorStore()` for `createRag`; `runVectorStoreConformance` for a store of your own; `createFakeRagClient({ matches? })` for UI/hook tests (`searches`, `indexed`, `removed`, `failNext`).

## Pitfalls

- Never take `scope` from the model or request body; derive it from the authenticated context.
- `index` embeds before writing; a provider failure leaves the old document intact. An empty document text clears its chunks.
- Cache key includes model; changing the model misses on purpose. Vectors of another dimension in the same scope are skipped by search.
- Fake embeddings prove plumbing, not language quality. Real quality needs a real embedding model.
- Metadata returned by search reaches the model; keep secrets and personal data out of it.
- `createRagServer` requires `content-type: application/json` and returns null for other paths; mount it on the fallback/route handler.
- The React hooks are headless: no markup or styles come from the package; follow `th-ui-screens` and the project design system.

Full reference: `node_modules/@tropicalhub/kit-rag/llms-full.txt` and `README.md`.

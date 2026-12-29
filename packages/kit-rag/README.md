<div align="center">

# 📚 @tropicalhub/kit-rag

**Declarative retrieval: chunk documents, embed with batching and a cache, store vectors in memory or Postgres, search by cosine similarity and expose a `similarity_search` tool.**

</div>

---

## ✨ Why

- 🧠 **Provider is swappable.** One `embed({ model, inputs })` contract; `createOpenAiEmbeddingProvider` speaks the OpenAI `/embeddings` dialect over `fetch` (OpenAI or any gateway), `createFakeEmbeddingProvider` is deterministic and local for tests.
- ✂️ **Chunks on the right boundary.** `chunkText` splits on paragraph, line, sentence or word boundaries with an overlap; `chunkDocument` attaches ids and metadata.
- 🔁 **Batches and cache.** `createRag` deduplicates texts, checks an LRU cache (SHA-256 of model + text), sends misses in batches of 64 (configurable) and writes each document atomically with `replaceDocument`.
- 🔒 **Scope never comes from the model.** Every store/search call carries the scope chosen by the application; the web route resolves it in `authenticate`. Postgres stores `double precision[]` vectors and computes cosine similarity in SQL — no extension required.
- 🛠️ **Ready for kit-ai.** `similaritySearchTool(rag, { scope: (context) => ... })` returns a `kit-tools`/`kit-ai` `ToolDefinition` with validated input/output.
- 🌐 **Both ends.** `createRagServer` (JSON endpoint with `index`/`search`/`remove`), a framework-free `createRagClient` and React/Next.js hooks (`RagProvider`, `useRagSearch`, `useRagIndex`, `"use client"`, no visual components).

## 📦 Install

```bash
bun add @tropicalhub/kit-rag @tropicalhub/kit-tools
```

## 🚀 Quick start

```ts
import {
  createFakeEmbeddingProvider,
  createMemoryVectorStore,
  createRag,
  similaritySearchTool,
} from "@tropicalhub/kit-rag";

const rag = createRag({
  provider: createFakeEmbeddingProvider(),
  store: createMemoryVectorStore(), // production: createPostgresVectorStore(sql) from /postgres
  batchSize: 64,
});

await rag.index("acme", [
  {
    id: "faq-invoice",
    text: "The invoice is sent by email after the order ships.",
    metadata: { source: "faq" },
  },
]);

const matches = await rag.search("acme", "when is the invoice sent?", { limit: 5, minScore: 0.2 });

const searchTool = similaritySearchTool(rag, {
  scope: (context) => context.principal ?? "", // tenant from the session, never from the model
});
```

`rag.index` returns `{ documents, chunks, embedded, cached }`; `rag.search` returns matches sorted by cosine `score` with `id`, `documentId`, `index`, `text`, optional `metadata`; `rag.remove(scope, documentId)` removes one document's chunks.

## 🧭 Pieces

### Embedding providers

- `createOpenAiEmbeddingProvider({ apiKey, defaultModel, url?, dimensions?, timeoutMs?, fetch? })`: `POST` with `{ model, input: string[], dimensions? }`, reorders vectors by `index`, returns `model`/`inputTokens`; failures are `RagError` (`auth`, `timeout`, `unavailable`, `invalid_response`, `configuration`).
- `createFakeEmbeddingProvider({ defaultModel?, dimensions? })`: deterministic token-hash vectors (shared words score higher), records `calls` and can `failNext(error)`.

### Store and Postgres

`VectorStore` has `replaceDocument(scope, documentId, chunks)`, `removeDocument(scope, documentId)` and `search(scope, vector, { limit?, minScore? })`. `createMemoryVectorStore()` and `createPostgresVectorStore(sql)` implement the same rules; apply `sql/rag.sql` first (idempotent). `runVectorStoreConformance` from `/testing` proves scope isolation, replacement, ordering, limits, dimension handling and empty-document clearing.

### Server, client and Next.js

```ts
// server: mount in Bun.serve or app/api/rag/route.ts
import { createRagServer } from "@tropicalhub/kit-rag/server";

export const ragServer = createRagServer({
  rag,
  authenticate: (request) => {
    const session = sessionOf(request);
    return session ? { scope: session.accountId } : null;
  },
});
// Next.js route handler: export async function POST(request: Request) { return (await ragServer.fetch(request)) ?? new Response(null, { status: 404 }); }
```

`POST <path>` (default `/rag`) takes JSON `{ action: "index", documents }`, `{ action: "search", query, limit?, minScore? }` or `{ action: "remove", documentId }` and answers JSON; `authenticate` returns `{ scope }` or null (401). Unauthenticated is 401, malformed is 400/415/422, a missing path returns null.

```ts
// client (framework-free)
import { createRagClient } from "@tropicalhub/kit-rag/client";
const client = createRagClient({
  url: "/api/rag",
  headers: () => ({ authorization: `Bearer ${token}` }),
});
await client.index([{ id: "faq", text: "..." }]);
const matches = await client.search("invoice", { limit: 3 });
```

```tsx
// React / Next.js (client component; hooks only, no markup from the package)
"use client";
import { RagProvider, useRagSearch, useRagIndex } from "@tropicalhub/kit-rag/react";

<RagProvider client={client}>
  <KnowledgeBase />
</RagProvider>;

function KnowledgeBase() {
  const search = useRagSearch(); // matches, isSearching, error, search(query, options), clear()
  const index = useRagIndex(); // isIndexing, error, lastResult, index(documents), remove(documentId)
  // draw with the project's primitives and design tokens
  return null;
}
```

## 🧪 Testing

- `createFakeEmbeddingProvider()` + `createMemoryVectorStore()` + `createRag` test indexing, cache and search with no network.
- `runVectorStoreConformance(name, setup, { skip? })` runs the store rules against memory or Postgres.
- `createFakeRagClient({ matches?, indexResult? })` records `searches`/`indexed`/`removed` and fails the next call with `failNext(error)` for UI tests.

## 🧩 Pitfalls

1. **Scope is the security boundary.** Always pass the tenant/account scope from the session; never accept a scope from model input. `similaritySearchTool` gets it through `scope(context)`.
2. **`index` replaces one document at a time.** Re-indexing the same `document.id` deletes its old chunks first; an empty text clears them. Embeddings are computed before any store write, so a provider failure leaves the old document intact.
3. **Cache keys include the model.** Changing the embedding model misses the cache on purpose; mixing dimensions in one scope is ignored by search (rows of another dimension are skipped).
4. **Fake embeddings are not semantic.** They hash shared tokens; enough to prove plumbing and ranking, not language quality.
5. **Plain Postgres, no pgvector.** Vectors are `double precision[]` and cosine runs in SQL; for very large catalogs add an index/extension later, the `VectorStore` contract stays the same.
6. **Never put secrets or personal data in metadata** if the tool exposes it to a model; matches return `metadata` as stored.
7. **`createRagServer` needs `content-type: application/json`** and returns `null` for another path, so mount it as the fallback or route handler.

## 🤝 Pairs well with

- 🧰 [`@tropicalhub/kit-tools`](https://www.npmjs.com/package/@tropicalhub/kit-tools): `similaritySearchTool` is a regular `ToolDefinition`.
- 🤖 [`@tropicalhub/kit-ai`](https://www.npmjs.com/package/@tropicalhub/kit-ai): pass the tool to an assistant (`tools: [{ tool: searchTool }]`).
- 💬 [`@tropicalhub/kit-chat`](https://www.npmjs.com/package/@tropicalhub/kit-chat): serve retrieval inside a durable conversation.

## 📄 License

MIT © Tropical Hub

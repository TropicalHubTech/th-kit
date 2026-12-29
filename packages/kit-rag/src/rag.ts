import {
  defineTool,
  type JsonSchema,
  type ToolAccess,
  type ToolContext,
  type ToolDefinition,
} from "@tropicalhub/kit-tools";
import { createMemoryEmbeddingCache, type EmbeddingCache } from "./cache.ts";
import {
  checkChunkOptions,
  chunkDocument,
  type ChunkOptions,
  type RagChunk,
  type RagDocument,
  type RagMetadata,
} from "./chunk.ts";
import { RagError } from "./errors.ts";
import type { EmbeddingProvider } from "./provider.ts";
import {
  checkDocumentId,
  checkScope,
  checkSearchOptions,
  type IndexedChunk,
  type RagMatch,
  type VectorSearchOptions,
  type VectorStore,
} from "./store.ts";

export interface RagOptions {
  provider: EmbeddingProvider;
  store: VectorStore;
  /** Model sent to the provider; default `provider.defaultModel`. */
  model?: string;
  /** Most texts sent to the provider in one call. Default 64. */
  batchSize?: number;
  chunk?: ChunkOptions;
  /** Cache of text + model -> vector. Default a memory LRU of 1000 entries; `null` turns it off. */
  cache?: EmbeddingCache | null;
  /** Size of the default memory cache. */
  cacheMaxEntries?: number;
}

export interface RagIndexResult {
  documents: number;
  chunks: number;
  /** Unique texts sent to the provider in this call. */
  embedded: number;
  /** Unique texts answered from the cache (including duplicates inside the call). */
  cached: number;
}

export interface RagSearchOptions extends VectorSearchOptions {
  signal?: AbortSignal;
}

export interface RagIndex {
  readonly model: string;
  /** Chunks each document, embeds (batching and cache), and replaces its chunks in the store. */
  index(
    scope: string,
    documents: readonly RagDocument[],
    options?: { signal?: AbortSignal },
  ): Promise<RagIndexResult>;
  search(scope: string, query: string, options?: RagSearchOptions): Promise<RagMatch[]>;
  remove(scope: string, documentId: string): Promise<number>;
}

export interface SimilarityToolOptions<Context extends ToolContext = ToolContext> {
  /** Tenant or collection, resolved from the authenticated context; never from model input. Required. */
  scope: (context: Context) => string;
  name?: string;
  title?: string;
  description?: string;
  access?: ToolAccess;
  /** Default result count for a call that sends no limit. Default 5. */
  limit?: number;
  minScore?: number;
}

export interface SimilarityToolInput {
  query: string;
  limit?: number;
}

export interface SimilarityToolOutput {
  matches: {
    id: string;
    documentId: string;
    index: number;
    text: string;
    score: number;
    metadata?: RagMetadata;
  }[];
}

const digest = async (value: string): Promise<string> => {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
};

const checkProviderVector = (value: unknown, where: string): number[] => {
  if (!Array.isArray(value) || value.length === 0)
    throw new RagError("invalid_response", `${where}: expected a non-empty vector`);
  const vector = value.map((entry) => {
    if (typeof entry !== "number" || !Number.isFinite(entry))
      throw new RagError("invalid_response", `${where}: vector has a non-finite number`);
    return entry;
  });
  return vector;
};

export function createRag(options: RagOptions): RagIndex {
  const model = options.model ?? options.provider.defaultModel;
  if (typeof model !== "string" || model.trim() === "")
    throw new RagError("configuration", "createRag: model must not be empty");
  if (typeof options.provider.embed !== "function")
    throw new RagError("configuration", "createRag: provider with embed() is required");
  const batchSize = options.batchSize ?? 64;
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 2048)
    throw new RagError(
      "configuration",
      "createRag: batchSize must be a whole number from 1 to 2048",
    );
  const chunkOptions = checkChunkOptions(options.chunk);
  const cache =
    options.cache === undefined
      ? createMemoryEmbeddingCache(
          options.cacheMaxEntries === undefined ? {} : { maxEntries: options.cacheMaxEntries },
        )
      : options.cache;

  async function embedTexts(
    texts: readonly string[],
    signal?: AbortSignal,
  ): Promise<{ vectors: number[][]; embedded: number; cached: number }> {
    if (texts.length === 0) return { vectors: [], embedded: 0, cached: 0 };
    const keys = await Promise.all(texts.map((text) => digest(`${model}\n${text}`)));
    const unique = new Map<string, string>();
    for (let index = 0; index < texts.length; index += 1) {
      const key = keys[index] as string;
      if (!unique.has(key)) unique.set(key, texts[index] as string);
    }
    const byKey = new Map<string, number[]>();
    const missing: string[] = [];
    let cached = 0;
    for (const key of unique.keys()) {
      const hit = cache ? await cache.get(key) : null;
      if (hit) {
        byKey.set(key, checkProviderVector(hit, `embedding cache[${key}]`));
        cached += 1;
      } else missing.push(key);
    }
    let embedded = 0;
    let dimension: number | undefined;
    for (let offset = 0; offset < missing.length; offset += batchSize) {
      const batchKeys = missing.slice(offset, offset + batchSize);
      const inputs = batchKeys.map((key) => unique.get(key) as string);
      const result = await options.provider.embed(
        { model, inputs },
        signal === undefined ? {} : { signal },
      );
      if (!result || !Array.isArray(result.vectors))
        throw new RagError("invalid_response", "embedding provider returned no vectors list");
      if (result.vectors.length !== inputs.length)
        throw new RagError(
          "invalid_response",
          `embedding provider returned ${result.vectors.length} vectors for ${inputs.length} inputs`,
        );
      for (let index = 0; index < batchKeys.length; index += 1) {
        const key = batchKeys[index] as string;
        const vector = checkProviderVector(
          result.vectors[index],
          `embedding provider[${offset + index}]`,
        );
        if (dimension === undefined) dimension = vector.length;
        else if (vector.length !== dimension)
          throw new RagError(
            "dimension_mismatch",
            `embedding provider returned ${vector.length} dimensions after ${dimension}`,
          );
        byKey.set(key, vector);
        if (cache) await cache.set(key, vector);
        embedded += 1;
      }
    }
    const vectors = keys.map((key) => [...(byKey.get(key) as number[])]);
    const lengths = new Set(vectors.map((vector) => vector.length));
    if (lengths.size > 1)
      throw new RagError("dimension_mismatch", "vectors of one batch have different dimensions");
    return { vectors, embedded, cached };
  }

  const rag: RagIndex = {
    model,
    async index(scope, documents, indexOptions = {}) {
      checkScope(scope);
      if (!Array.isArray(documents))
        throw new RagError("invalid_input", "documents must be a list");
      const seen = new Set<string>();
      const chunks: RagChunk[] = [];
      for (const document of documents) {
        if (typeof document?.id !== "string" || document.id.trim() === "")
          throw new RagError("invalid_input", "every document needs a non-empty id");
        if (seen.has(document.id))
          throw new RagError("invalid_input", `document "${document.id}" is declared twice`);
        seen.add(document.id);
        chunks.push(...chunkDocument(document, chunkOptions));
      }
      const embedded = await embedTexts(
        chunks.map((chunk) => chunk.text),
        indexOptions.signal,
      );
      const byDocument = new Map<string, IndexedChunk[]>();
      chunks.forEach((chunk, index) => {
        const list = byDocument.get(chunk.documentId) ?? [];
        list.push({ ...chunk, vector: embedded.vectors[index] as number[] });
        byDocument.set(chunk.documentId, list);
      });
      for (const document of documents)
        await options.store.replaceDocument(scope, document.id, byDocument.get(document.id) ?? []);
      return {
        documents: documents.length,
        chunks: chunks.length,
        embedded: embedded.embedded,
        cached: embedded.cached,
      };
    },
    async search(scope, query, searchOptions = {}) {
      checkScope(scope);
      if (typeof query !== "string" || query.trim() === "")
        throw new RagError("invalid_input", "query must not be empty");
      const { limit, minScore } = checkSearchOptions(searchOptions);
      const embedded = await embedTexts([query], searchOptions.signal);
      return options.store.search(scope, embedded.vectors[0] as number[], { limit, minScore });
    },
    async remove(scope, documentId) {
      checkScope(scope);
      checkDocumentId(documentId);
      return options.store.removeDocument(scope, documentId);
    },
  };
  return rag;
}

/** A `kit-tools`/`kit-ai` tool that searches `rag` in the scope derived from the authenticated context. */
export function similaritySearchTool<Context extends ToolContext = ToolContext>(
  rag: RagIndex,
  options: SimilarityToolOptions<Context>,
): ToolDefinition<SimilarityToolInput, SimilarityToolOutput, Context> {
  if (typeof options.scope !== "function")
    throw new RagError("configuration", "similarity_search: scope(context) is required");
  const defaultLimit = options.limit ?? 5;
  if (!Number.isInteger(defaultLimit) || defaultLimit < 1 || defaultLimit > 20)
    throw new RagError(
      "configuration",
      "similarity_search: limit must be a whole number from 1 to 20",
    );
  const minScore = options.minScore ?? 0;
  if (!Number.isFinite(minScore))
    throw new RagError("configuration", "similarity_search: minScore must be a finite number");
  const outputSchema: JsonSchema = {
    type: "object",
    additionalProperties: false,
    required: ["matches"],
    properties: {
      matches: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["id", "documentId", "index", "text", "score"],
          properties: {
            id: { type: "string" },
            documentId: { type: "string" },
            index: { type: "integer" },
            text: { type: "string" },
            score: { type: "number" },
            metadata: { type: "object" },
          },
        },
      },
    },
  };
  return defineTool<SimilarityToolInput, SimilarityToolOutput, Context>({
    name: options.name ?? "similarity_search",
    ...(options.title ? { title: options.title } : {}),
    description:
      options.description ??
      "Searches the knowledge base for passages similar to the query and returns the closest matches.",
    access: options.access ?? "authenticated",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["query"],
      properties: {
        query: { type: "string", minLength: 1, maxLength: 1000 },
        limit: { type: "integer", minimum: 1, maximum: 20 },
      },
    },
    outputSchema,
    async execute(input, context) {
      const scope = options.scope(context);
      checkScope(scope);
      const matches = await rag.search(scope, input.query, {
        limit: input.limit ?? defaultLimit,
        minScore,
      });
      return {
        matches: matches.map((match) => ({
          id: match.id,
          documentId: match.documentId,
          index: match.index,
          text: match.text,
          score: match.score,
          ...(match.metadata ? { metadata: match.metadata } : {}),
        })),
      };
    },
  });
}

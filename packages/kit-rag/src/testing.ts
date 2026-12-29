import { describe, expect, test } from "bun:test";
import type { RagClient } from "./client.ts";
import type { RagDocument } from "./chunk.ts";
import type { RagIndexResult } from "./rag.ts";
import type { IndexedChunk, RagMatch, VectorStore } from "./store.ts";

export {
  createFakeEmbeddingProvider,
  createOpenAiEmbeddingProvider,
  type EmbeddingProvider,
  type FakeEmbeddingProvider,
} from "./provider.ts";
export { createMemoryEmbeddingCache } from "./cache.ts";
export { createMemoryVectorStore } from "./memory.ts";
export { createRag, similaritySearchTool } from "./rag.ts";

export interface FakeRagClient extends RagClient {
  readonly searches: { query: string; limit?: number; minScore?: number }[];
  readonly indexed: readonly RagDocument[][];
  readonly removed: string[];
  failNext(error: Error): void;
}

/** Deterministic client for UI tests: returns the scripted matches and records every call. */
export function createFakeRagClient(
  options: { matches?: readonly RagMatch[]; indexResult?: RagIndexResult } = {},
): FakeRagClient {
  const searches: { query: string; limit?: number; minScore?: number }[] = [];
  const indexed: RagDocument[][] = [];
  const removed: string[] = [];
  const failures: Error[] = [];
  const matches = options.matches ?? [];
  const defaultIndex: RagIndexResult = options.indexResult ?? {
    documents: 0,
    chunks: 0,
    embedded: 0,
    cached: 0,
  };
  return {
    searches,
    indexed,
    removed,
    failNext(error) {
      failures.push(error);
    },
    async index(documents) {
      const failure = failures.shift();
      if (failure) throw failure;
      indexed.push(structuredClone([...documents]));
      return {
        documents: documents.length,
        chunks: documents.length,
        embedded: documents.length,
        cached: defaultIndex.cached,
      };
    },
    async search(query, call = {}) {
      const failure = failures.shift();
      if (failure) throw failure;
      searches.push({
        query,
        ...(call.limit === undefined ? {} : { limit: call.limit }),
        ...(call.minScore === undefined ? {} : { minScore: call.minScore }),
      });
      return structuredClone(matches.filter((match) => match.score >= (call.minScore ?? 0))).slice(
        0,
        call.limit ?? 5,
      );
    },
    async remove(documentId) {
      const failure = failures.shift();
      if (failure) throw failure;
      removed.push(documentId);
      return 1;
    },
  };
}

const vector = (values: number[]): IndexedChunk => ({
  id: "doc#0",
  documentId: "doc",
  index: 0,
  text: "hello",
  vector: values,
});

/** The rules every vector store keeps: scope isolation, replace, remove, cosine ordering and limits. */
export function runVectorStoreConformance(
  name: string,
  setup: () => Promise<{ store: VectorStore }> | { store: VectorStore },
  options: { skip?: boolean } = {},
): void {
  const suite = options.skip ? describe.skip : describe;
  suite(`vector store conformance: ${name}`, () => {
    test("a scope is isolated from every other scope", async () => {
      const { store } = await setup();
      await store.replaceDocument("acme", "doc", [{ ...vector([1, 0]), id: "acme#0" }]);
      await store.replaceDocument("other", "doc", [{ ...vector([1, 0]), id: "other#0" }]);
      expect((await store.search("acme", [1, 0])).map((match) => match.id)).toEqual(["acme#0"]);
      expect(await store.search("missing", [1, 0])).toEqual([]);
      expect(await store.removeDocument("other", "doc")).toBe(1);
      expect((await store.search("other", [1, 0])).map((match) => match.id)).toEqual([]);
      expect((await store.search("acme", [1, 0])).map((match) => match.id)).toEqual(["acme#0"]);
    });

    test("replace swaps the chunks of one document and returns the stored count", async () => {
      const { store } = await setup();
      const replaced = await store.replaceDocument("acme", "doc", [
        { ...vector([1, 0]), id: "doc#0", metadata: { source: "faq", page: 2 } },
        { ...vector([0, 1]), id: "doc#1", index: 1, text: "bye" },
      ]);
      expect(replaced).toBe(2);
      expect(await store.search("acme", [0, 1], { limit: 1 })).toMatchObject([
        { id: "doc#1", documentId: "doc", index: 1, text: "bye", score: 1 },
      ]);
      expect((await store.search("acme", [1, 0]))[0]).toMatchObject({
        id: "doc#0",
        metadata: { source: "faq", page: 2 },
      });
      expect(await store.replaceDocument("acme", "doc", [{ ...vector([0, 1]), id: "doc#0" }])).toBe(
        1,
      );
      expect((await store.search("acme", [1, 0])).map((match) => match.id)).toEqual(["doc#0"]);
      expect(await store.removeDocument("acme", "doc")).toBe(1);
      expect(await store.removeDocument("acme", "doc")).toBe(0);
      expect(await store.search("acme", [1, 0])).toEqual([]);
    });

    test("search orders by cosine, applies minScore, limit and ignores another dimension", async () => {
      const { store } = await setup();
      await store.replaceDocument("acme", "doc", [
        { ...vector([1, 0]), id: "doc#0" },
        { ...vector([0.8, 0.6]), id: "doc#1" },
        { ...vector([0, 1]), id: "doc#2" },
        { ...vector([1, 0, 0]), id: "doc#3" },
      ]);
      const all = await store.search("acme", [1, 0]);
      expect(all.map((match) => [match.id, Math.round(match.score * 100) / 100])).toEqual([
        ["doc#0", 1],
        ["doc#1", 0.8],
        ["doc#2", 0],
      ]);
      expect(
        (await store.search("acme", [1, 0], { minScore: 0.5 })).map((match) => match.id),
      ).toEqual(["doc#0", "doc#1"]);
      expect((await store.search("acme", [1, 0], { limit: 1 })).map((match) => match.id)).toEqual([
        "doc#0",
      ]);
      expect(await store.search("acme", [0, 0])).toEqual([]);
    });

    test("a document with no chunks clears what was indexed before", async () => {
      const { store } = await setup();
      await store.replaceDocument("acme", "doc", [vector([1, 0])]);
      expect(await store.replaceDocument("acme", "doc", [])).toBe(0);
      expect(await store.search("acme", [1, 0])).toEqual([]);
    });
  });
}

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { runTool } from "@tropicalhub/kit-tools";
import {
  chunkDocument,
  chunkText,
  createFakeEmbeddingProvider,
  createMemoryEmbeddingCache,
  createMemoryVectorStore,
  createOpenAiEmbeddingProvider,
  createRag,
  RagError,
  similaritySearchTool,
} from "./index.ts";
import { createPostgresVectorStore } from "./postgres.ts";
import { runVectorStoreConformance } from "./testing.ts";

describe("chunkText", () => {
  test("keeps short text whole and splits long text within maxChars with overlap", () => {
    expect(chunkText("  ")).toEqual([]);
    expect(chunkText("hello world")).toEqual(["hello world"]);
    const text = Array.from(
      { length: 12 },
      (_, index) => `Paragraph ${index} has enough words to read.`,
    ).join("\n\n");
    const chunks = chunkText(text, { maxChars: 90, overlapChars: 15 });
    expect(chunks.length).toBeGreaterThan(3);
    expect(chunks.every((chunk) => chunk.length <= 90)).toBe(true);
    expect(chunks.join("\n").length).toBeGreaterThanOrEqual(text.length);
    const second = chunkText(text, { maxChars: 90, overlapChars: 15 })[1] as string;
    const first = chunkText(text, { maxChars: 90, overlapChars: 15 })[0] as string;
    expect(first).not.toBe(second);
    expect(second).toContain("Paragraph");
  });

  test("validates options and builds chunks with document metadata", () => {
    expect(() => chunkText("x", { maxChars: 5 })).toThrow("maxChars");
    expect(() => chunkText("x", { maxChars: 50, overlapChars: 50 })).toThrow("overlapChars");
    expect(
      chunkDocument(
        { id: "doc", text: "one\n\ntwo", metadata: { page: 1 } },
        { maxChars: 100, overlapChars: 0 },
      ),
    ).toEqual([
      { id: "doc#0", documentId: "doc", index: 0, text: "one\n\ntwo", metadata: { page: 1 } },
    ]);
    expect(() => chunkDocument({ id: "", text: "x" })).toThrow("document.id");
  });
});

describe("embedding providers and cache", () => {
  test("the OpenAI-dialect provider sends the batch and orders vectors by index", async () => {
    const seen: { url: string; body: Record<string, unknown>; auth: string | null }[] = [];
    const provider = createOpenAiEmbeddingProvider({
      apiKey: "secret",
      defaultModel: "embed-small",
      dimensions: 3,
      url: "https://gateway.test/embeddings",
      fetch: (async (url: RequestInfo | URL, init?: RequestInit) => {
        seen.push({
          url: String(url),
          body: JSON.parse(String(init?.body)) as Record<string, unknown>,
          auth: new Headers(init?.headers).get("authorization"),
        });
        return Response.json({
          model: "embed-small",
          usage: { prompt_tokens: 4 },
          data: [
            { index: 1, embedding: [0, 1, 0] },
            { index: 0, embedding: [1, 0, 0] },
          ],
        });
      }) as typeof fetch,
    });
    const result = await provider.embed({ model: "embed-small", inputs: ["a", "b"] });
    expect(seen).toEqual([
      {
        url: "https://gateway.test/embeddings",
        body: { model: "embed-small", input: ["a", "b"], dimensions: 3 },
        auth: "Bearer secret",
      },
    ]);
    expect(result).toEqual({
      vectors: [
        [1, 0, 0],
        [0, 1, 0],
      ],
      model: "embed-small",
      inputTokens: 4,
    });
  });

  test("provider failures are typed and a wrong vector count is invalid_response", async () => {
    const wrong = createOpenAiEmbeddingProvider({
      apiKey: "k",
      defaultModel: "m",
      fetch: (async () => Response.json({ data: [{ embedding: [1] }] })) as unknown as typeof fetch,
    });
    await expect(wrong.embed({ model: "m", inputs: ["a", "b"] })).rejects.toMatchObject({
      code: "invalid_response",
    });
    const unauthorized = createOpenAiEmbeddingProvider({
      apiKey: "k",
      defaultModel: "m",
      fetch: (async () => new Response("no", { status: 401 })) as unknown as typeof fetch,
    });
    await expect(unauthorized.embed({ model: "m", inputs: ["a"] })).rejects.toMatchObject({
      code: "auth",
    });
    const timedOut = createOpenAiEmbeddingProvider({
      apiKey: "k",
      defaultModel: "m",
      timeoutMs: 5,
      fetch: ((_url: RequestInfo | URL, init?: RequestInit) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () =>
            reject(new DOMException("aborted", "AbortError")),
          );
        })) as typeof fetch,
    });
    await expect(timedOut.embed({ model: "m", inputs: ["a"] })).rejects.toMatchObject({
      code: "timeout",
    });
  });

  test("the fake provider is deterministic and texts that share words score higher", async () => {
    const fake = createFakeEmbeddingProvider({ dimensions: 12 });
    const first = await fake.embed({ model: "m", inputs: ["red apple fruit", "red apple"] });
    const second = await fake.embed({ model: "m", inputs: ["red apple fruit", "red apple"] });
    expect(first.vectors).toEqual(second.vectors);
    expect(fake.calls).toHaveLength(2);
    expect(first.vectors[0]).toHaveLength(12);
    const dot = first.vectors[0]!.reduce(
      (sum, value, index) => sum + value * first.vectors[1]![index]!,
      0,
    );
    expect(dot).toBeGreaterThan(0.5);
    fake.failNext(new Error("down"));
    await expect(fake.embed({ model: "m", inputs: ["x"] })).rejects.toThrow("down");
  });

  test("the memory cache is an LRU with copies", async () => {
    const cache = createMemoryEmbeddingCache({ maxEntries: 2 });
    cache.set("a", [1]);
    cache.set("b", [2]);
    expect(cache.get("a")).toEqual([1]);
    cache.set("c", [3]);
    expect(cache.get("b")).toBeNull();
    expect(cache.get("a")).toEqual([1]);
    expect(cache.get("c")).toEqual([3]);
    expect(cache.size).toBe(2);
  });
});

describe("RAG index", () => {
  test("indexes chunks with batching and cache, searches in scope and removes a document", async () => {
    const provider = createFakeEmbeddingProvider({ dimensions: 16 });
    const store = createMemoryVectorStore();
    const rag = createRag({ provider, store, batchSize: 2 });
    const documents = [
      {
        id: "faq",
        text: "The invoice is sent by email after the order ships. Refunds take five business days.",
        metadata: { source: "faq" },
      },
      { id: "policy", text: "Returns are accepted within thirty days with the receipt." },
      { id: "shipping", text: "Orders ship within one business day." },
    ];
    const indexed = await rag.index("acme", documents);
    expect(indexed.documents).toBe(3);
    expect(indexed.chunks).toBe(3);
    expect(indexed.embedded).toBe(3);
    expect(indexed.cached).toBe(0);
    expect(provider.calls.map((batch) => batch.length)).toEqual([2, 1]);
    const again = await rag.index("acme", documents);
    expect(again).toMatchObject({ chunks: 3, embedded: 0, cached: 3 });
    expect(provider.calls).toHaveLength(2);

    const found = await rag.search("acme", "when is the invoice sent by email", { minScore: 0.1 });
    expect(found.length).toBeGreaterThan(0);
    expect(found[0]?.documentId).toBe("faq");
    expect(found[0]?.metadata).toEqual({ source: "faq" });
    expect(found[0]?.score).toBeGreaterThan(0);
    expect(await rag.search("other", "invoice email", { minScore: 0.1 })).toEqual([]);

    expect(await rag.remove("acme", "faq")).toBe(1);
    expect(await rag.remove("acme", "faq")).toBe(0);
    const after = await rag.search("acme", "invoice email");
    expect(after.map((match) => match.documentId)).not.toContain("faq");
  });

  test("a query is cached and an empty document clears old chunks", async () => {
    const provider = createFakeEmbeddingProvider();
    const rag = createRag({ provider, store: createMemoryVectorStore() });
    await rag.index("acme", [{ id: "doc", text: "alpha beta gamma" }]);
    const calls = provider.calls.length;
    await rag.search("acme", "alpha beta");
    await rag.search("acme", "alpha beta");
    expect(provider.calls.length).toBe(calls + 1);
    expect(await rag.index("acme", [{ id: "doc", text: "   " }])).toMatchObject({ chunks: 0 });
    expect(await rag.search("acme", "alpha beta")).toEqual([]);
    expect(() => createRag({ provider, store: createMemoryVectorStore(), batchSize: 0 })).toThrow(
      "batchSize",
    );
  });

  test("the similarity_search tool resolves scope from context and validates input", async () => {
    const provider = createFakeEmbeddingProvider();
    const store = createMemoryVectorStore();
    const rag = createRag({ provider, store });
    await rag.index("ana", [{ id: "note", text: "The password rotates every Monday morning." }]);
    const tool = similaritySearchTool(rag, { scope: (context) => context.principal ?? "" });
    expect(tool.access).toBe("authenticated");
    expect(tool.name).toBe("similarity_search");
    const ok = await runTool(
      tool,
      { query: "when does the password rotate" },
      { principal: "ana" },
    );
    expect(ok).toMatchObject({ ok: true });
    if (ok.ok) {
      const output = ok.output as {
        matches: { documentId: string; score: number; metadata?: unknown }[];
      };
      expect(output.matches[0]?.documentId).toBe("note");
      expect(output.matches[0]?.score).toBeGreaterThan(0);
    }
    expect(await runTool(tool, { query: "" }, { principal: "ana" })).toEqual({
      ok: false,
      reason: "bad_input",
    });
    expect(await runTool(tool, { query: "x", limit: 99 }, { principal: "ana" })).toEqual({
      ok: false,
      reason: "bad_input",
    });
    expect(await runTool(tool, { query: "password" }, { principal: null })).toEqual({
      ok: false,
      reason: "forbidden",
    });
    expect(
      await runTool(
        similaritySearchTool(rag, { scope: () => "" }),
        { query: "password" },
        { principal: "ana" },
      ),
    ).toEqual({ ok: false, reason: "failed" });
    expect(() => similaritySearchTool(rag, { scope: null as never })).toThrow("scope");
    expect(() => createOpenAiEmbeddingProvider({ apiKey: "", defaultModel: "m" })).toThrow(
      RagError,
    );
  });
});

const url = Bun.env.TEST_DATABASE_URL;
const sql = url ? new Bun.SQL(url) : undefined;
beforeAll(async () => {
  if (url && sql)
    await sql.unsafe(await Bun.file(new URL("../sql/rag.sql", import.meta.url)).text());
});
afterAll(async () => {
  if (sql) await sql.close();
});
runVectorStoreConformance("memory", () => ({ store: createMemoryVectorStore() }));
runVectorStoreConformance(
  "postgres",
  async () => {
    if (!sql) throw new Error("no database");
    await sql`TRUNCATE kit_rag_chunks`;
    return { store: createPostgresVectorStore(sql) };
  },
  { skip: !url },
);

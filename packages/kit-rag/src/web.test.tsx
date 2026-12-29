import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { createRagClient, RagClientError } from "./client.ts";
import { createFakeEmbeddingProvider, createMemoryVectorStore } from "./index.ts";
import { createRag, type RagIndex } from "./rag.ts";
import {
  RagProvider,
  useRagIndex,
  useRagSearch,
  type UseRagIndex,
  type UseRagSearch,
} from "./react.ts";
import { createRagServer } from "./server.ts";
import { createFakeRagClient } from "./testing.ts";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
beforeAll(() => GlobalRegistrator.register());
afterAll(() => GlobalRegistrator.unregister());

function fixture() {
  const rag: RagIndex = createRag({
    provider: createFakeEmbeddingProvider(),
    store: createMemoryVectorStore(),
  });
  const server = createRagServer({
    rag,
    authenticate: (request) => {
      const scope = request.headers.get("x-scope");
      return scope ? { scope } : null;
    },
  });
  const fetchOf = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const response = await server.fetch(new Request(String(input), init));
    return response ?? new Response(null, { status: 404 });
  }) as typeof fetch;
  return { rag, server, fetchOf };
}

test("the RAG server indexes, searches and removes in the authenticated scope", async () => {
  const { fetchOf } = fixture();
  const client = createRagClient({
    url: "http://app.test/rag",
    headers: { "x-scope": "acme" },
    fetch: fetchOf,
  });
  expect(
    await client.index([
      { id: "faq", text: "The invoice is sent by email after the order ships." },
    ]),
  ).toMatchObject({ documents: 1, chunks: 1, embedded: 1, cached: 0 });
  const found = await client.search("invoice sent by email", { minScore: 0.1 });
  expect(found[0]?.documentId).toBe("faq");
  const outsider = createRagClient({
    url: "http://app.test/rag",
    headers: { "x-scope": "other" },
    fetch: fetchOf,
  });
  expect(await outsider.search("invoice sent by email", { minScore: 0.1 })).toEqual([]);
  expect(await client.remove("faq")).toBe(1);
  expect(await client.search("invoice sent by email")).toEqual([]);

  const anonymous = createRagClient({ url: "http://app.test/rag", fetch: fetchOf });
  await expect(anonymous.search("invoice")).rejects.toBeInstanceOf(RagClientError);
  await expect(anonymous.search("invoice")).rejects.toMatchObject({
    code: "unauthenticated",
    status: 401,
  });
  const wrongType = await fetchOf("http://app.test/rag", {
    method: "POST",
    headers: { "x-scope": "acme", "content-type": "text/plain" },
    body: "hi",
  });
  expect(wrongType.status).toBe(415);
  expect(await fetchOf("http://app.test/other", { method: "POST" })).toBeInstanceOf(Response);
});

test("useRagSearch and useRagIndex drive the fake client without visual components", async () => {
  const fake = createFakeRagClient({
    matches: [
      {
        id: "faq#0",
        documentId: "faq",
        index: 0,
        text: "The invoice is sent by email.",
        score: 0.9,
      },
    ],
  });
  let search: UseRagSearch | null = null;
  let index: UseRagIndex | null = null;
  function Screen() {
    search = useRagSearch();
    index = useRagIndex();
    return createElement("p", null, search.matches[0]?.text ?? "empty");
  }
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () => {
    root.render(createElement(RagProvider, { client: fake }, createElement(Screen)));
  });
  await act(async () => {
    await search!.search("invoice", { limit: 3, minScore: 0.2 });
  });
  expect(search!.matches).toHaveLength(1);
  expect(search!.isSearching).toBe(false);
  expect(host.textContent).toBe("The invoice is sent by email.");
  expect(fake.searches).toEqual([{ query: "invoice", limit: 3, minScore: 0.2 }]);
  await act(async () => {
    const result = await index!.index([{ id: "doc", text: "hello" }]);
    expect(result).toMatchObject({ documents: 1, chunks: 1 });
  });
  expect(fake.indexed).toEqual([[{ id: "doc", text: "hello" }]]);
  await act(async () => {
    expect(await index!.remove("doc")).toBe(1);
  });
  expect(fake.removed).toEqual(["doc"]);
  await act(async () => {
    root.unmount();
  });
});

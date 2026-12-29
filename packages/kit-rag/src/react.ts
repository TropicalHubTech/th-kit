"use client";
// Thin React/Next.js hooks over `createRagClient`: search and index state only. No visual component; the knowledge-base
// screen uses the project's own primitives and texts.
import {
  createContext,
  createElement,
  useContext,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from "react";
import type { RagClient } from "./client.ts";
import type { RagDocument } from "./chunk.ts";
import type { RagIndexResult } from "./rag.ts";
import type { RagMatch } from "./store.ts";

export type { RagClient };

const RagContext = createContext<RagClient | null>(null);

export function RagProvider(props: { client: RagClient; children?: ReactNode }): ReactElement {
  return createElement(RagContext.Provider, { value: props.client }, props.children);
}

export function useRagClient(): RagClient {
  const client = useContext(RagContext);
  if (client === null)
    throw new Error("useRagSearch/useRagIndex need a <RagProvider client={...}> above them");
  return client;
}

export interface RagErrorState {
  code: string;
  detail?: string;
}

const errorOf = (error: unknown): RagErrorState => {
  if (typeof error === "object" && error !== null && "code" in error) {
    const code = String((error as { code: unknown }).code);
    const message = error instanceof Error ? error.message : undefined;
    return { code, ...(message === undefined || message === code ? {} : { detail: message }) };
  }
  return { code: "unavailable", ...(error instanceof Error ? { detail: error.message } : {}) };
};

export interface UseRagSearch {
  matches: readonly RagMatch[];
  isSearching: boolean;
  error: RagErrorState | null;
  search(
    query: string,
    options?: { limit?: number; minScore?: number; signal?: AbortSignal },
  ): Promise<readonly RagMatch[]>;
  clear(): void;
}

export function useRagSearch(): UseRagSearch {
  const client = useRagClient();
  const [matches, setMatches] = useState<readonly RagMatch[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [error, setError] = useState<RagErrorState | null>(null);
  const active = useRef<AbortController | null>(null);
  return {
    matches,
    isSearching,
    error,
    async search(query, options = {}) {
      active.current?.abort(new DOMException("superseded", "AbortError"));
      const controller = new AbortController();
      active.current = controller;
      const onAbort = () => controller.abort(options.signal?.reason);
      if (options.signal) {
        if (options.signal.aborted) controller.abort(options.signal.reason);
        else options.signal.addEventListener("abort", onAbort, { once: true });
      }
      setIsSearching(true);
      setError(null);
      try {
        const found = await client.search(query, {
          ...(options.limit === undefined ? {} : { limit: options.limit }),
          ...(options.minScore === undefined ? {} : { minScore: options.minScore }),
          signal: controller.signal,
        });
        if (active.current === controller) setMatches(found);
        return found;
      } catch (caught) {
        if (active.current === controller && !controller.signal.aborted) {
          setError(errorOf(caught));
          setMatches([]);
        }
        return [];
      } finally {
        options.signal?.removeEventListener("abort", onAbort);
        if (active.current === controller) {
          active.current = null;
          setIsSearching(false);
        }
      }
    },
    clear() {
      active.current?.abort(new DOMException("cleared", "AbortError"));
      active.current = null;
      setMatches([]);
      setError(null);
      setIsSearching(false);
    },
  };
}

export interface UseRagIndex {
  isIndexing: boolean;
  error: RagErrorState | null;
  lastResult: RagIndexResult | null;
  index(
    documents: readonly RagDocument[],
    options?: { signal?: AbortSignal },
  ): Promise<RagIndexResult | null>;
  remove(documentId: string, options?: { signal?: AbortSignal }): Promise<number | null>;
}

export function useRagIndex(): UseRagIndex {
  const client = useRagClient();
  const [isIndexing, setIsIndexing] = useState(false);
  const [error, setError] = useState<RagErrorState | null>(null);
  const [lastResult, setLastResult] = useState<RagIndexResult | null>(null);
  return {
    isIndexing,
    error,
    lastResult,
    async index(documents, options = {}) {
      setIsIndexing(true);
      setError(null);
      try {
        const result = await client.index(documents, options);
        setLastResult(result);
        return result;
      } catch (caught) {
        setError(errorOf(caught));
        return null;
      } finally {
        setIsIndexing(false);
      }
    },
    async remove(documentId, options = {}) {
      setIsIndexing(true);
      setError(null);
      try {
        return await client.remove(documentId, options);
      } catch (caught) {
        setError(errorOf(caught));
        return null;
      } finally {
        setIsIndexing(false);
      }
    },
  };
}

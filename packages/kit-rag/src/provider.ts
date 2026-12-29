import { RagError } from "./errors.ts";

export interface EmbeddingRequest {
  model: string;
  inputs: readonly string[];
}

export interface EmbeddingResult {
  vectors: number[][];
  /** The model that actually served the call, when the provider reports one. */
  model?: string;
  inputTokens?: number | null;
}

/** A provider is one batch call: same order as `inputs`, one finite vector per input. `fetch` and the fake live beside it. */
export interface EmbeddingProvider {
  readonly defaultModel: string;
  embed(request: EmbeddingRequest, options?: { signal?: AbortSignal }): Promise<EmbeddingResult>;
}

export interface OpenAiEmbeddingOptions {
  apiKey: string;
  defaultModel: string;
  /** Default `https://api.openai.com/v1/embeddings`; a gateway with the same dialect goes here. */
  url?: string;
  /** Optional dimensions parameter sent to models that accept one. */
  dimensions?: number;
  timeoutMs?: number;
  fetch?: typeof fetch;
}

interface OpenAiEmbeddingResponse {
  data?: { embedding?: unknown; index?: number }[];
  model?: string;
  usage?: { prompt_tokens?: number };
}

const DEFAULT_URL = "https://api.openai.com/v1/embeddings";
const DEFAULT_TIMEOUT_MS = 30_000;

const finiteVector = (value: unknown, where: string): number[] => {
  if (!Array.isArray(value) || value.length === 0)
    throw new RagError("invalid_response", `${where}: expected a non-empty vector`);
  const vector = value.map(Number);
  if (vector.some((entry) => !Number.isFinite(entry)))
    throw new RagError("invalid_response", `${where}: vector has a non-finite number`);
  return vector;
};

/** OpenAI-dialect `/embeddings` over plain fetch: works with OpenAI and any gateway of that dialect. */
export function createOpenAiEmbeddingProvider(options: OpenAiEmbeddingOptions): EmbeddingProvider {
  if (options.apiKey === "")
    throw new RagError("configuration", "embedding provider: apiKey must not be empty");
  if (options.defaultModel.trim() === "")
    throw new RagError("configuration", "embedding provider: defaultModel must not be empty");
  if (
    options.dimensions !== undefined &&
    (!Number.isInteger(options.dimensions) || options.dimensions < 1)
  )
    throw new RagError(
      "configuration",
      "embedding provider: dimensions must be a positive integer",
    );
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0)
    throw new RagError("configuration", "embedding provider: timeoutMs must be a positive number");
  const send = options.fetch ?? fetch;
  const url = options.url ?? DEFAULT_URL;
  return {
    defaultModel: options.defaultModel,
    async embed(request, call = {}) {
      if (request.inputs.length === 0) return { vectors: [], model: request.model };
      const timeout = AbortSignal.timeout(timeoutMs);
      const signal = call.signal ? AbortSignal.any([call.signal, timeout]) : timeout;
      let response: Response;
      try {
        response = await send(url, {
          method: "POST",
          headers: {
            authorization: `Bearer ${options.apiKey}`,
            "content-type": "application/json",
          },
          body: JSON.stringify({
            model: request.model,
            input: request.inputs,
            ...(options.dimensions === undefined ? {} : { dimensions: options.dimensions }),
          }),
          signal,
        });
      } catch (error) {
        const timedOut = timeout.aborted && !call.signal?.aborted;
        throw new RagError(
          timedOut ? "timeout" : "unavailable",
          timedOut ? "embedding request timed out" : "embedding request could not be sent",
          { cause: error },
        );
      }
      if (response.status === 401 || response.status === 403) {
        await response.body?.cancel().catch(() => undefined);
        throw new RagError("auth", `embedding server refused credentials (${response.status})`, {
          status: response.status,
        });
      }
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        throw new RagError("unavailable", `embedding server answered ${response.status}`, {
          status: response.status,
        });
      }
      let body: OpenAiEmbeddingResponse;
      try {
        body = (await response.json()) as OpenAiEmbeddingResponse;
      } catch (error) {
        throw new RagError("invalid_response", "embedding server answered invalid JSON", {
          cause: error,
        });
      }
      const data = Array.isArray(body.data) ? [...body.data] : [];
      if (data.length !== request.inputs.length)
        throw new RagError(
          "invalid_response",
          `embedding server returned ${data.length} vectors for ${request.inputs.length} inputs`,
        );
      data.sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
      const vectors = data.map((entry, index) =>
        finiteVector(entry.embedding, `embedding[${index}]`),
      );
      const model = typeof body.model === "string" ? body.model : request.model;
      return {
        vectors,
        model,
        ...(typeof body.usage?.prompt_tokens === "number"
          ? { inputTokens: body.usage.prompt_tokens }
          : {}),
      };
    },
  };
}

export interface FakeEmbeddingProvider extends EmbeddingProvider {
  /** Every batch sent to the fake, in order. */
  readonly calls: string[][];
  /** The next embed call throws this error. */
  failNext(error: Error): void;
  reset(): void;
}

const hashToken = (token: string, seed = 0x811c9dc5): number => {
  let hash = seed;
  for (let index = 0; index < token.length; index += 1) {
    hash ^= token.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
};

const tokensOf = (text: string): string[] =>
  (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).slice(0, 400);

/**
 * Deterministic in-process embeddings: tokens are hashed into `dimensions` buckets, the same text always gives the same
 * vector, and texts that share words have positive cosine similarity. It is not a language model; use it in tests.
 */
export function createFakeEmbeddingProvider(
  options: { defaultModel?: string; dimensions?: number } = {},
): FakeEmbeddingProvider {
  const dimensions = options.dimensions ?? 16;
  if (!Number.isInteger(dimensions) || dimensions < 1 || dimensions > 4096)
    throw new RagError("configuration", "fake embedding provider: dimensions must be 1 to 4096");
  const calls: string[][] = [];
  const failures: Error[] = [];
  const vectorOf = (text: string): number[] => {
    const vector = Array.from({ length: dimensions }, () => 0);
    const tokens = tokensOf(text);
    if (tokens.length === 0) {
      vector[0] = 1;
      return vector;
    }
    for (const token of tokens) {
      const hash = hashToken(token);
      const bucket = hash % dimensions;
      const sign = hash >>> 31 === 0 ? 1 : -1;
      vector[bucket] = (vector[bucket] ?? 0) + sign;
    }
    const norm = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0));
    return norm === 0 ? vector.map(() => 0) : vector.map((value) => value / norm);
  };
  return {
    defaultModel: options.defaultModel ?? "fake/embedding",
    calls,
    failNext(error) {
      failures.push(error);
    },
    reset() {
      calls.length = 0;
      failures.length = 0;
    },
    async embed(request) {
      calls.push([...request.inputs]);
      const failure = failures.shift();
      if (failure) throw failure;
      return {
        vectors: request.inputs.map(vectorOf),
        model: request.model,
        inputTokens: request.inputs.reduce((sum, input) => sum + tokensOf(input).length, 0),
      };
    },
  };
}

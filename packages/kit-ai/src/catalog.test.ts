import { describe, expect, test } from "bun:test";
import {
  createMemoryModelListStore,
  createModelCatalog,
  ModelCatalogError,
  type ModelCatalogOptions,
  type ProviderDeclaration,
} from "./catalog.ts";
import { runToolLoop } from "./loop.ts";
import { createPostgresModelListStore, fromBunSql } from "./postgres.ts";
import { UnknownPriceError } from "./pricing.ts";
import type { AiProvider, CompletionRequest } from "./types.ts";

// A stand-in for the providers, answering in the shapes their model APIs document.
interface Call {
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown> | undefined;
}

function server(answer: (url: URL, call: Call) => unknown) {
  const calls: Call[] = [];
  const send = (async (input: string | URL | Request, init?: RequestInit) => {
    const call: Call = {
      url: String(input),
      headers: Object.fromEntries(new Headers(init?.headers).entries()),
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    };
    calls.push(call);
    init?.signal?.throwIfAborted();
    const found = await answer(new URL(call.url), call);
    return found instanceof Response ? found : Response.json(found as Record<string, unknown>);
  }) as typeof fetch;
  return { calls, fetch: send };
}

const catalogOf = <Name extends string>(
  providers: Record<Name, ProviderDeclaration>,
  answer: (url: URL, call: Call) => unknown,
  options: Partial<ModelCatalogOptions<Name>> = {},
) => {
  const fake = server(answer);
  return { ...fake, catalog: createModelCatalog({ providers, fetch: fake.fetch, ...options }) };
};

const supported = (value: boolean) => ({ supported: value });
const claude = (id: string, name: string, line: string, created: string, extra = {}) => ({
  type: "model",
  id,
  display_name: name,
  created_at: created,
  lifecycle: "active",
  line,
  max_input_tokens: 1_000_000,
  max_tokens: 128_000,
  capabilities: {
    image_input: supported(true),
    pdf_input: supported(true),
    structured_outputs: supported(true),
    thinking: { supported: true },
    effort: {
      supported: true,
      low: supported(true),
      medium: supported(true),
      max: supported(false),
    },
  },
  ...extra,
});
const anthropicPage = (data: unknown[], more = false) => ({
  data,
  has_more: more,
  first_id: "first",
  last_id: (data.at(-1) as { id?: string } | undefined)?.id ?? null,
});

const ANTHROPIC = { main: { driver: "anthropic", apiKey: "key-a" } } as const;
const OPUS = claude("claude-opus-5-6", "Claude Opus 5.6", "opus", "2026-12-01T00:00:00Z");
const OLD_OPUS = claude("claude-opus-4-8", "Claude Opus 4.8", "opus", "2026-05-01T00:00:00Z");

const rejection = async (work: Promise<unknown>) => {
  try {
    await work;
  } catch (error) {
    return error as { code?: string; reason?: string; message: string };
  }
  throw new Error("did not throw");
};

describe("listing", () => {
  test("Anthropic: every page, with what the API says about each model", async () => {
    const { catalog, calls } = catalogOf(ANTHROPIC, (url) =>
      url.searchParams.get("after_id") ? anthropicPage([OLD_OPUS]) : anthropicPage([OPUS], true),
    );
    const { models, isStale } = await catalog.list("main");
    expect(isStale).toBe(false);
    expect(calls.map((call) => call.url)).toEqual([
      "https://api.anthropic.com/v1/models?limit=1000",
      "https://api.anthropic.com/v1/models?limit=1000&after_id=claude-opus-5-6",
    ]);
    expect(calls[0]?.headers).toMatchObject({
      "x-api-key": "key-a",
      "anthropic-version": "2023-06-01",
    });
    expect(models[0]).toEqual({
      id: "claude-opus-5-6",
      provider: "main",
      driver: "anthropic",
      kind: "chat",
      name: "Claude Opus 5.6",
      maker: "anthropic",
      makerName: "Anthropic",
      family: "opus",
      releasedAt: "2026-12-01T00:00:00.000Z",
      contextWindow: 1_000_000,
      maxOutput: 128_000,
      capabilities: {
        vision: true,
        pdf: true,
        structuredOutput: true,
        reasoning: true,
        effort: ["low", "medium"],
      },
      price: expect.objectContaining({ source: "kit" }),
    });
  });

  test("what the API does not say stays absent", async () => {
    const { catalog } = catalogOf(ANTHROPIC, () =>
      anthropicPage([{ id: "claude-new-9", created_at: "1970-01-01T00:00:00Z", line: null }]),
    );
    const [model] = (await catalog.list("main")).models;
    expect(model).toEqual({
      id: "claude-new-9",
      provider: "main",
      driver: "anthropic",
      kind: "chat",
      name: "Claude New 9",
      maker: "anthropic",
      makerName: "Anthropic",
    });
  });

  test("OpenRouter: the maker is not the provider, the price is the API's, and kinds are separate", async () => {
    const { catalog, calls } = catalogOf(
      { router: { driver: "openrouter", apiKey: "key-o" } },
      (url) =>
        url.searchParams.get("offset")
          ? {
              data: [
                {
                  id: "acme/vector-2",
                  name: "Acme: Vector 2",
                  architecture: { output_modalities: ["embeddings"] },
                  pricing: { prompt: "-1", completion: "-1" },
                },
              ],
              links: { next: null },
            }
          : {
              data: [
                {
                  id: "meta-llama/llama-4-scout",
                  name: "Meta: Llama 4 Scout",
                  created: 1_740_000_000,
                  context_length: 327_680,
                  architecture: {
                    input_modalities: ["text", "image"],
                    output_modalities: ["text"],
                  },
                  pricing: {
                    prompt: "0.0000002",
                    completion: "0.0000008",
                    overrides: [{ min_prompt_tokens: 128_000, prompt: "0.0000004" }],
                  },
                  top_provider: { max_completion_tokens: 16_384 },
                  supported_parameters: ["tools", "max_tokens"],
                },
              ],
              links: { next: "/api/v1/models?offset=1000&limit=1000" },
            },
    );
    const { models } = await catalog.list("router", { kind: "all" });
    expect(calls[0]?.url).toBe(
      "https://openrouter.ai/api/v1/models?output_modalities=all&limit=1000",
    );
    expect(calls[1]?.headers.authorization).toBe("Bearer key-o");
    expect(models[0]).toMatchObject({
      name: "Llama 4 Scout",
      maker: "meta",
      makerName: "Meta",
      family: "llama-scout",
      kind: "chat",
      maxOutput: 16_384,
      capabilities: { vision: true, pdf: false, tools: true, reasoning: false },
      price: {
        source: "api",
        inputUsdMicrosPerMillionTokens: 200_000,
        outputUsdMicrosPerMillionTokens: 800_000,
        longContext: { overInputTokens: 128_000, inputUsdMicrosPerMillionTokens: 400_000 },
      },
    });
    expect(models[1]).toMatchObject({ kind: "embedding", maker: "acme", makerName: "Acme" });
    expect(models[1]?.price).toBeUndefined();
    expect((await catalog.list("router")).models).toHaveLength(1);
    expect(calls).toHaveLength(2);
  });

  test("OpenAI: ids become names, and what does not converse is kept apart", async () => {
    const ids = [
      "gpt-5-mini",
      "gpt-5-mini-2025-08-07",
      "text-embedding-3-small",
      "whisper-1",
      "gpt-image-2",
      "omni-moderation-latest",
    ];
    const { catalog } = catalogOf({ openai: { driver: "openai", apiKey: "k" } }, () => ({
      object: "list",
      data: ids.map((id) => ({ id, created: 1_750_000_000, owned_by: "system" })),
      has_more: false,
    }));
    const all = (await catalog.list("openai", { kind: "all" })).models;
    expect(all.map((model) => model.kind)).toEqual([
      "chat",
      "chat",
      "embedding",
      "audio",
      "image",
      "moderation",
    ]);
    // Two models never share a name.
    expect(all.slice(0, 2).map((model) => model.name)).toEqual([
      "GPT-5 Mini",
      "GPT-5 Mini (2025-08-07)",
    ]);
    expect(all[0]?.maker).toBe("openai");
    expect((await catalog.list("openai")).models).toHaveLength(2);
    expect((await catalog.list("openai", { kind: "audio" })).models).toHaveLength(1);
  });

  test("Gemini: its own route, header and page token", async () => {
    const { catalog, calls } = catalogOf(
      { google: { driver: "gemini", apiKey: "key-g" } },
      (url) =>
        url.searchParams.get("pageToken")
          ? {
              models: [
                {
                  name: "models/gemini-embedding-001",
                  displayName: "Gemini Embedding",
                  supportedGenerationMethods: ["embedContent"],
                },
              ],
            }
          : {
              models: [
                {
                  name: "models/gemini-3-flash",
                  displayName: "Gemini 3 Flash",
                  inputTokenLimit: 1_048_576,
                  outputTokenLimit: 65_536,
                  supportedGenerationMethods: ["generateContent"],
                  thinking: true,
                },
              ],
              nextPageToken: "next",
            },
    );
    const { models } = await catalog.list("google", { kind: "all" });
    expect(calls[0]?.url).toBe(
      "https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000",
    );
    expect(calls[0]?.headers["x-goog-api-key"]).toBe("key-g");
    expect(models.map((model) => [model.id, model.kind, model.maker])).toEqual([
      ["gemini-3-flash", "chat", "google"],
      ["gemini-embedding-001", "embedding", "google"],
    ]);
    expect(models[0]).toMatchObject({
      contextWindow: 1_048_576,
      capabilities: { reasoning: true },
    });
  });

  test("Groq, Mistral and DeepSeek say more than an id", async () => {
    const bodies: Record<string, unknown> = {
      "api.groq.com": {
        data: [
          { id: "llama-3.1-8b-instant", owned_by: "Meta", context_window: 131_072, active: true },
          { id: "llama-2-7b", owned_by: "Meta", active: false },
        ],
      },
      "api.mistral.ai": [
        {
          id: "mistral-large-4-0",
          name: "mistral-large-4-0",
          owned_by: "mistralai",
          created: 1_790_000_000,
          max_context_length: 256_000,
          aliases: ["mistral-large-latest"],
          capabilities: { completion_chat: true, function_calling: true, vision: false },
        },
        { id: "mistral-embed", capabilities: { completion_chat: false, embedding: true } },
      ],
      "api.deepseek.com": {
        data: [
          {
            id: "deepseek-v4-pro",
            name: "DeepSeek V4 Pro",
            context_window: 1_000_000,
            max_output_tokens: 384_000,
            input_modalities: ["text"],
            effort: { supported_levels: ["low", "high"] },
          },
        ],
      },
    };
    const { catalog } = catalogOf(
      {
        groq: { driver: "groq", apiKey: "k" },
        mistral: { driver: "mistral", apiKey: "k" },
        deepseek: { driver: "deepseek", apiKey: "k" },
      },
      (url) => bodies[url.host],
    );
    const { models, errors } = await catalog.listAll({ kind: "all" });
    expect(errors).toEqual([]);
    const by = Object.fromEntries(models.map((model) => [model.id, model]));
    expect(by["llama-3.1-8b-instant"]).toMatchObject({
      name: "Llama 3.1 8B Instant",
      maker: "meta",
      contextWindow: 131_072,
    });
    expect(by["llama-2-7b"]?.isDeprecated).toBe(true);
    expect(by["mistral-large-4-0"]).toMatchObject({
      name: "Mistral Large 4.0",
      maker: "mistral",
      contextWindow: 256_000,
      capabilities: { tools: true, vision: false },
      // The table, by the exact id.
      price: { source: "kit" },
    });
    expect(by["mistral-large-4-0"]?.releasedAt).toBeUndefined();
    expect(by["mistral-embed"]?.kind).toBe("embedding");
    expect(by["deepseek-v4-pro"]).toMatchObject({
      maker: "deepseek",
      maxOutput: 384_000,
      capabilities: { vision: false, effort: ["low", "high"] },
    });
  });

  test("xAI: prices in cents per 100 million tokens, and the long context from the threshold", async () => {
    const { catalog, calls } = catalogOf({ xai: { driver: "xai", apiKey: "k" } }, () => ({
      models: [
        {
          id: "grok-4.5",
          aliases: ["grok-4.5-latest"],
          created: 1_790_000_000,
          input_modalities: ["text", "image"],
          output_modalities: ["text"],
          prompt_text_token_price: 20_000,
          completion_text_token_price: 60_000,
          prompt_text_token_price_long_context: 40_000,
          completion_text_token_price_long_context: 0,
          long_context_threshold: 200_000,
        },
      ],
    }));
    const [model] = (await catalog.list("xai")).models;
    expect(calls[0]?.url).toBe("https://api.x.ai/v1/language-models");
    expect(model?.price).toEqual({
      source: "api",
      inputUsdMicrosPerMillionTokens: 2_000_000,
      outputUsdMicrosPerMillionTokens: 6_000_000,
      longContext: {
        overInputTokens: 199_999,
        inputUsdMicrosPerMillionTokens: 4_000_000,
        outputUsdMicrosPerMillionTokens: 6_000_000,
      },
    });
    // An alias of the list has the model's price.
    expect(catalog.pricing("xai").priceOf("grok-4.5-latest").outputUsdMicrosPerMillionTokens).toBe(
      6_000_000,
    );
  });

  test("any OpenAI-compatible address, with no key and no maker", async () => {
    const { catalog, calls } = catalogOf(
      {
        local: { driver: "ollama" },
        own: { driver: "openai-compatible", url: "https://models.example.com/v1/" },
      },
      () => ({ data: [{ id: "llama3.2:3b", created: 1_700_000_000, owned_by: "library" }] }),
    );
    const { models } = await catalog.listAll();
    expect(calls.map((call) => call.url)).toEqual([
      "http://localhost:11434/v1/models",
      "https://models.example.com/v1/models",
    ]);
    expect(calls[0]?.headers.authorization).toBeUndefined();
    expect(models[0]).toMatchObject({ name: "Llama 3.2 3B", family: "llama" });
    expect(models[0]?.maker).toBeUndefined();
    // Ollama's date is when the file changed, not a release.
    expect(models[0]?.releasedAt).toBeUndefined();
  });

  test("failures are the kit's errors, and never carry the key or the body", async () => {
    for (const [answer, code] of [
      [new Response("bad key-a", { status: 401 }), "refused"],
      [new Response("", { status: 400 }), "refused"],
      [new Response("", { status: 429 }), "unavailable"],
      [new Response("", { status: 503 }), "unavailable"],
      [new Response("<html>"), "invalid_response"],
      [Response.json({ nothing: true }), "invalid_response"],
    ] as const) {
      const { catalog } = catalogOf(ANTHROPIC, () => answer.clone());
      const error = await rejection(catalog.list("main"));
      expect(error.code).toBe(code);
      expect(error.message).not.toContain("key-a");
    }
  });

  test("a deadline, a size limit and pages that do not end", async () => {
    const slow = createModelCatalog({
      providers: ANTHROPIC,
      timeoutMs: 20,
      fetch: ((_: unknown, init: RequestInit) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener("abort", () => reject(new Error("aborted")));
        })) as unknown as typeof fetch,
    });
    expect((await rejection(slow.list("main"))).code).toBe("timeout");
    const big = catalogOf(ANTHROPIC, () => anthropicPage([OPUS]), { maxBytes: 100 });
    expect((await rejection(big.catalog.list("main"))).message).toContain("too large");
    const loop = catalogOf(ANTHROPIC, () => anthropicPage([OPUS], true));
    expect((await rejection(loop.catalog.list("main"))).message).toContain("do not end");
  });

  test("the key is not sent to another host a page names", async () => {
    const { catalog, calls } = catalogOf({ router: { driver: "openrouter", apiKey: "k" } }, () => ({
      data: [],
      links: { next: "https://elsewhere.example.com/models" },
    }));
    expect((await rejection(catalog.list("router"))).code).toBe("invalid_response");
    expect(calls).toHaveLength(1);
  });

  test("declarations: an unknown driver or a missing address stops at the start", () => {
    expect(() => createModelCatalog({ providers: { a: { driver: "nope" as "openai" } } })).toThrow(
      "unknown driver",
    );
    expect(() => createModelCatalog({ providers: { a: { driver: "openai-compatible" } } })).toThrow(
      "give its url",
    );
    expect(() =>
      createModelCatalog({ providers: { a: { driver: "openai-compatible", url: "host/v1" } } }),
    ).toThrow("not an address");
  });

  test("a hosted driver without a key is not configured, and nothing is sent", async () => {
    const { catalog, calls } = catalogOf({ openai: { driver: "openai" } }, () => ({ data: [] }));
    expect(catalog.providers()).toEqual([
      { name: "openai", driver: "openai", canList: true, isConfigured: false },
    ]);
    expect((await rejection(catalog.list("openai"))).code).toBe("not_configured");
    expect((await catalog.listAll()).models).toEqual([]);
    const ask = catalog.provider("openai", { model: "m" }).complete({} as CompletionRequest);
    expect((await rejection(ask)).code).toBe("not_configured");
    expect(calls).toHaveLength(0);
  });
});

describe("memory", () => {
  const withClock = () => {
    const state = { time: 0, isDown: false, models: [OLD_OPUS] as unknown[] };
    const errors: unknown[] = [];
    const made = catalogOf(
      ANTHROPIC,
      () => (state.isDown ? new Response("", { status: 500 }) : anthropicPage(state.models)),
      {
        now: () => state.time,
        ttlMs: 1000,
        retryMs: 100,
        onError: (error) => errors.push(error),
      },
    );
    return { ...made, state, errors };
  };

  test("kept until it is old or asked again; one read for many askers", async () => {
    const { catalog, calls, state } = withClock();
    await Promise.all([catalog.list("main"), catalog.list("main"), catalog.list("main")]);
    await catalog.list("main");
    expect(calls).toHaveLength(1);
    await catalog.list("main", { refresh: true });
    expect(calls).toHaveLength(2);
    state.time = 2000;
    state.models = [OPUS, OLD_OPUS];
    expect((await catalog.list("main")).models).toHaveLength(2);
  });

  test("a provider that is down: the last good list, said to be old, without hammering it", async () => {
    const { catalog, calls, state, errors } = withClock();
    await catalog.list("main");
    state.time = 2000;
    state.isDown = true;
    const old = await catalog.list("main");
    expect(old).toMatchObject({ isStale: true, error: "unavailable", fetchedAt: 0 });
    expect(old.models).toHaveLength(1);
    expect(errors).toHaveLength(1);
    await catalog.list("main");
    expect(calls).toHaveLength(2);
    state.time = 2200;
    state.isDown = false;
    expect((await catalog.list("main")).isStale).toBe(false);
  });

  test("an empty answer does not erase a list that had models", async () => {
    const { catalog, state } = withClock();
    await catalog.list("main");
    state.models = [];
    const kept = await catalog.list("main", { refresh: true });
    expect(kept).toMatchObject({ isStale: true, error: "invalid_response" });
    expect(kept.models).toHaveLength(1);
  });

  test("a store shares the list between processes; forget drops it", async () => {
    const store = createMemoryModelListStore();
    const first = catalogOf(ANTHROPIC, () => anthropicPage([OPUS]), { store });
    await first.catalog.list("main");
    const second = catalogOf(ANTHROPIC, () => new Response("", { status: 500 }), { store });
    expect((await second.catalog.list("main")).models).toHaveLength(1);
    expect(second.calls).toHaveLength(0);
    await second.catalog.forget("main");
    expect((await rejection(second.catalog.list("main"))).code).toBe("unavailable");
  });

  test("a store that fails does not hide the provider", async () => {
    const errors: unknown[] = [];
    const broken = async () => {
      throw new Error("down");
    };
    const { catalog } = catalogOf(ANTHROPIC, () => anthropicPage([OPUS]), {
      store: { load: broken, save: broken, delete: broken },
      onError: (error) => errors.push(error),
    });
    expect((await catalog.list("main")).models).toHaveLength(1);
    expect(errors).toHaveLength(2);
  });
});

describe("choosing", () => {
  test("a family resolves to its newest; a new one appears; the chosen id stays", async () => {
    let models: unknown[] = [OLD_OPUS];
    const { catalog } = catalogOf(ANTHROPIC, () => anthropicPage(models));
    const chosen = (await catalog.resolve("main", { family: "opus" })).id;
    expect(chosen).toBe("claude-opus-4-8");
    models = [OPUS, OLD_OPUS];
    await catalog.list("main", { refresh: true });
    expect((await catalog.resolve("main", { family: "opus" })).id).toBe("claude-opus-5-6");
    expect((await catalog.newerThan("main", chosen))?.id).toBe("claude-opus-5-6");
    // The provider of a chosen id calls that id, whatever is listed.
    expect(catalog.provider("main", { model: chosen }).defaultModel).toBe(chosen);
    const error = await rejection(catalog.resolve("main", { family: "haiku" }));
    expect(error).toBeInstanceOf(ModelCatalogError);
    expect(error).toMatchObject({ code: "model_unknown", reason: "no_match" });
  });

  test("the subscription has no list: a family is the program's alias", async () => {
    const { catalog, calls } = catalogOf(
      { plan: { driver: "claude-subscription", apiKey: "token" } },
      () => anthropicPage([]),
    );
    expect(catalog.providers()[0]?.canList).toBe(false);
    expect(await catalog.resolve("plan", { family: "opus" })).toMatchObject({
      id: "opus",
      name: "Claude Opus",
      isAlias: true,
    });
    expect(await rejection(catalog.list("plan"))).toMatchObject({
      reason: "listing_unsupported",
    });
    expect(await catalog.newerThan("plan", "claude-opus-4-8")).toBeUndefined();
    expect((await catalog.listAll()).errors).toEqual([]);
    expect(calls).toHaveLength(0);
    const provider = catalog.provider("plan", { model: "opus" });
    expect(provider.isCovered).toBe(true);
    // A model the table prices for the API still costs nothing here, so no ceiling stops it.
    for (const model of ["opus", "claude-opus-4-8"])
      expect(provider.pricing?.priceOf(model).inputUsdMicrosPerMillionTokens).toBe(0);
  });

  test("a name that was not declared", async () => {
    const { catalog } = catalogOf(ANTHROPIC, () => anthropicPage([]));
    expect(await rejection(catalog.list("other" as "main"))).toMatchObject({
      reason: "unknown_provider",
    });
  });
});

const PRICE = (input: number) => ({
  inputUsdMicrosPerMillionTokens: input,
  outputUsdMicrosPerMillionTokens: input * 2,
});

describe("prices", () => {
  const routed = (declaration: Partial<ProviderDeclaration>, prices = {}) =>
    catalogOf(
      { router: { driver: "openrouter", apiKey: "k", ...declaration } },
      () => ({
        data: [{ id: "acme/one", pricing: { prompt: "0.000001", completion: "0.000002" } }],
      }),
      { prices },
    );

  test("yours, then the API's, then the table; the source is said", async () => {
    const yours = routed({ prices: { "acme/one": PRICE(7) } }, { "acme/one": PRICE(9) });
    expect((await yours.catalog.list("router")).models[0]?.price).toEqual({
      ...PRICE(7),
      source: "project",
    });
    const general = routed({}, { "acme/one": PRICE(9) });
    expect((await general.catalog.list("router")).models[0]?.price?.source).toBe("project");
    const api = routed({});
    expect((await api.catalog.list("router")).models[0]?.price?.source).toBe("api");
    const table = catalogOf(ANTHROPIC, () => anthropicPage([OPUS]));
    expect((await table.catalog.list("main")).models[0]?.price?.source).toBe("kit");
  });

  test("the API's price is read before the first call when nothing was listed yet", async () => {
    const { catalog } = routed({});
    const pricing = catalog.pricing("router");
    expect(() => pricing.priceOf("acme/one")).toThrow(UnknownPriceError);
    await pricing.load?.("acme/one");
    expect(pricing.priceOf("acme/one").inputUsdMicrosPerMillionTokens).toBe(1_000_000);
  });

  const usage = { prompt_tokens: 10, completion_tokens: 5 };
  const completion = (_: URL, call: Call) => ({
    model: call.body?.model,
    choices: [{ message: { content: "done" }, finish_reason: "stop" }],
    usage,
  });
  const ask = (provider: AiProvider) =>
    runToolLoop({
      provider,
      request: {
        model: provider.defaultModel,
        system: "Answer.",
        messages: [{ role: "user", content: "hello" }],
        schemaName: "answer",
        schema: { type: "object" },
        maxOutputTokens: 100,
        temperature: 0.2,
      },
      tools: [],
      toolContext: {} as Parameters<typeof runToolLoop>[0]["toolContext"],
      maxSteps: 1,
      budgetMicros: 10_000_000,
    });

  test("a paid call with a ceiling and no price is refused before it is sent", async () => {
    const fake = server(completion);
    const catalog = createModelCatalog({
      providers: { openai: { driver: "openai", apiKey: "k" } },
      fetch: fake.fetch,
    });
    const refused = await ask(catalog.provider("openai", { model: "gpt-unpriced" }));
    expect(refused).toMatchObject({ ok: false, providerCode: "price_unknown" });
    expect(fake.calls).toHaveLength(0);
  });

  test("the API's price follows the list as it is renewed", async () => {
    let price = "0.000001";
    let time = 0;
    const { catalog } = catalogOf(
      { router: { driver: "openrouter", apiKey: "k" } },
      () => ({ data: [{ id: "acme/one", pricing: { prompt: price, completion: price } }] }),
      { now: () => time, ttlMs: 1000 },
    );
    const pricing = catalog.pricing("router");
    await pricing.load?.("acme/one");
    price = "0.000004";
    time = 2000;
    await pricing.load?.("acme/one");
    expect(pricing.priceOf("acme/one").inputUsdMicrosPerMillionTokens).toBe(4_000_000);
  });

  test("Claude is called on its Messages API, at the declared address", async () => {
    const fake = server((_, call) => ({
      id: "msg",
      type: "message",
      role: "assistant",
      model: call.body?.model,
      content: [{ type: "text", text: "{}" }],
      stop_reason: "end_turn",
      usage: { input_tokens: 10, output_tokens: 5 },
    }));
    const catalog = createModelCatalog({
      providers: { main: { driver: "anthropic", apiKey: "k" } },
      fetch: fake.fetch,
    });
    const result = await ask(catalog.provider("main", { model: "claude-opus-4-8" }));
    expect(result.ok).toBe(true);
    expect(fake.calls[0]?.url).toBe("https://api.anthropic.com/v1/messages");
  });

  test("each driver talks in its own dialect, to its own address", async () => {
    const fake = server(completion);
    const one = { "a-model": PRICE(1) };
    const catalog = createModelCatalog({
      providers: {
        openai: { driver: "openai", apiKey: "k" },
        openrouter: { driver: "openrouter", apiKey: "k" },
        gemini: { driver: "gemini", apiKey: "k" },
        local: { driver: "ollama", isCovered: true },
      },
      prices: one,
      fetch: fake.fetch,
    });
    const send = async (name: "openai" | "openrouter" | "gemini" | "local") => {
      expect((await ask(catalog.provider(name, { model: "a-model" }))).ok).toBe(true);
      return fake.calls.at(-1) as Call;
    };
    const openai = await send("openai");
    expect(openai.url).toBe("https://api.openai.com/v1/chat/completions");
    expect(openai.body).toHaveProperty("max_completion_tokens");
    expect(Object.keys(openai.body ?? {})).not.toContain("max_tokens");
    expect(Object.keys(openai.body ?? {})).not.toContain("temperature");
    expect(Object.keys(openai.body ?? {})).not.toContain("reasoning");
    const openrouter = await send("openrouter");
    expect(openrouter.body).toMatchObject({ reasoning: { enabled: false } });
    expect(openrouter.body).toHaveProperty("max_tokens");
    expect((await send("gemini")).url).toBe(
      "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
    );
    const local = await send("local");
    expect(local.url).toBe("http://localhost:11434/v1/chat/completions");
  });
});

const url = Bun.env.TEST_DATABASE_URL;

describe.skipIf(!url)("model list store (postgres)", () => {
  test("keeps the last good list, and an older one does not replace it", async () => {
    const sql = new Bun.SQL(url as string);
    await sql.unsafe(await Bun.file(new URL("../sql/ai-models.sql", import.meta.url)).text());
    await sql.unsafe("TRUNCATE ai_model_lists");
    const store = createPostgresModelListStore(fromBunSql(sql));
    const list = (id: string, fetchedAt: number) => ({
      models: [{ id, kind: "chat" as const, name: id }],
      fetchedAt,
    });
    expect(await store.load("a")).toBeNull();
    await store.save("a", list("new", 2_000_000));
    await store.save("a", list("old", 1_000_000));
    expect(await store.load("a")).toEqual(list("new", 2_000_000));
    await store.save("a", list("newer", 3_000_000));
    expect((await store.load("a"))?.models[0]?.id).toBe("newer");
    // Two catalogs, one database: the second reads what the first kept.
    const first = catalogOf(ANTHROPIC, () => anthropicPage([OPUS]), { store });
    await first.catalog.list("main");
    const second = catalogOf(ANTHROPIC, () => new Response("", { status: 500 }), { store });
    expect((await second.catalog.list("main")).models[0]?.id).toBe("claude-opus-5-6");
    expect(second.calls).toHaveLength(0);
    await store.delete("a");
    expect(await store.load("a")).toBeNull();
    await sql.close();
  });
});

// Entries in the shape of OpenCode's public lists, cut to the fields that matter.
describe("opencode", () => {
  const NOW = Date.parse("2027-03-01T12:00:00Z");
  const OPENCODE = { main: { driver: "opencode", apiKey: "key-oc" } } as const;
  const usd = (input: number, output: number) => ({
    text: { input: { price: input }, output: { price: output } },
  });
  const entry = (id: string, extra: Record<string, unknown> = {}) => ({
    id,
    object: "model",
    created: 1_798_884_815,
    owned_by: "opencode",
    type: "chat",
    cost: usd(1, 4),
    ...extra,
  });
  const listing = (...data: unknown[]) => ({ object: "list", data });
  const priced = async (cost: unknown) => {
    const { catalog } = catalogOf(OPENCODE, () => listing(entry("one", { cost })), {
      now: () => NOW,
    });
    return (await catalog.list("main")).models[0]?.price;
  };

  test("the list is public: read with no key, and a key or header given never goes to it", async () => {
    const open = catalogOf({ main: { driver: "opencode" } }, () => listing(entry("glm-5.3")));
    expect((await open.catalog.listAll()).models.map(({ id }) => id)).toEqual(["glm-5.3"]);
    expect(open.catalog.providers()[0]?.isConfigured).toBe(false);

    const keyed = catalogOf(
      { main: { driver: "opencode", apiKey: "key-oc", headers: { "x-own": "secret" } } },
      (url) =>
        url.pathname.endsWith("/models")
          ? listing(entry("glm-5.3"))
          : { choices: [{ message: { content: "hi" } }], usage: {} },
    );
    await keyed.catalog.list("main");
    await keyed.catalog.provider("main", { model: "glm-5.3" }).complete({
      model: "glm-5.3",
      system: "s",
      messages: [{ role: "user", content: "q" }],
      schemaName: "answer",
      schema: {},
      maxOutputTokens: 10,
      temperature: 0,
    });
    expect(keyed.calls.map(({ url }) => url)).toEqual([
      "https://opencode.ai/inference/openai/v1/models",
      "https://opencode.ai/inference/openai/v1/chat/completions",
    ]);
    expect(keyed.calls[0]?.headers).toEqual({ accept: "application/json" });
    expect(keyed.calls[1]?.headers).toMatchObject({
      authorization: "Bearer key-oc",
      "x-own": "secret",
    });
  });

  test("the exact id, who made it, its limits and the API's price with the longer prompt's tier", async () => {
    const { catalog } = catalogOf(
      OPENCODE,
      () =>
        listing(
          entry("glm-5.3", {
            name: "GLM-5.3",
            canonical_id: "zhipuai/glm-5.3",
            release_date: "2026-11-02",
            modalities: { input: ["text", "image/png", "application/pdf"], output: ["text"] },
            limit: { context: 1_000_000, input: 800_000, output: 128_000 },
            capabilities: {
              tools: { supported: true },
              reasoning: { supported: true, effort: ["low", "high"] },
              structured_output: false,
            },
            cost: {
              text: {
                input: {
                  price: 1.5,
                  cache: { read: 0.1 },
                  overrides: [{ when: { context: { gt: 200_000 } }, price: 3 }],
                },
                output: { price: 6 },
              },
            },
          }),
        ),
      { now: () => NOW },
    );
    expect((await catalog.list("main")).models[0]).toEqual({
      id: "glm-5.3",
      provider: "main",
      driver: "opencode",
      kind: "chat",
      name: "GLM-5.3",
      maker: "zai",
      makerName: "Z.ai",
      family: "glm",
      releasedAt: "2026-11-02T00:00:00.000Z",
      contextWindow: 1_000_000,
      maxOutput: 128_000,
      capabilities: {
        vision: true,
        pdf: true,
        tools: true,
        structuredOutput: false,
        reasoning: true,
        effort: ["low", "high"],
      },
      price: {
        inputUsdMicrosPerMillionTokens: 1_500_000,
        outputUsdMicrosPerMillionTokens: 6_000_000,
        longContext: {
          overInputTokens: 200_000,
          inputUsdMicrosPerMillionTokens: 3_000_000,
          outputUsdMicrosPerMillionTokens: 6_000_000,
        },
        source: "api",
      },
    });
  });

  test("what does not converse is told apart, and an unexpected field does not drop a model", async () => {
    const { catalog } = catalogOf(OPENCODE, () =>
      listing(
        entry("a-chat", { name: 7, limit: "large", release_date: "soon", canonical_id: null }),
        entry("no-type", { type: undefined }),
        entry("voyage-4", { type: "embedding" }),
        entry("jev-1.16", { type: "decision" }),
        entry("sonic-3", { type: "speech" }),
        entry("gpt-live-1", { type: "realtime" }),
        entry("veo-3.1", { type: "video" }),
        entry("something-new", { type: "hologram" }),
      ),
    );
    const { models } = await catalog.list("main", { kind: "all" });
    expect(Object.fromEntries(models.map(({ id, kind }) => [id, kind]))).toEqual({
      "a-chat": "chat",
      "no-type": "chat",
      "voyage-4": "embedding",
      "jev-1.16": "other",
      "sonic-3": "audio",
      "gpt-live-1": "audio",
      "veo-3.1": "video",
      "something-new": "other",
    });
    expect((await catalog.list("main")).models.map(({ id, name }) => [id, name])).toEqual([
      ["a-chat", "A Chat"],
      ["no-type", "No Type"],
    ]);
  });

  test("a factor by date counts inside its window; by the hour, the dearer one", async () => {
    const times = async (...multipliers: unknown[]) =>
      (await priced({ ...usd(1, 4), multipliers }))?.inputUsdMicrosPerMillionTokens;
    const peak = {
      when: {
        utc_days: { in: ["mon", "fri"] },
        any: [{ all: [{ utc_hours: { gte: "01:00" } }, { utc_hours: { lt: "04:00" } }] }],
      },
      factor: 2,
    };
    expect(await times(peak)).toBe(2_000_000);
    expect(await times({ when: { utc_hours: { gte: "01:00" } }, factor: 0.5 })).toBe(1_000_000);
    expect(await times({ when: { date: { gte: "2027-03-01" } }, factor: 3 })).toBe(3_000_000);
    expect(await times({ when: { date: { lt: "2027-03-02" } }, factor: 0.5 })).toBe(500_000);
    expect(await times({ when: { date: { lt: "2027-03-01" } }, factor: 3 })).toBe(1_000_000);
    expect(await times({ when: { date: { gte: "2027-03-02" } }, factor: 3 })).toBe(1_000_000);
    // A plain call asks for no batch and no service tier, whatever their factor looks like.
    expect(
      await times(
        { when: { batch: { equals: true } }, factor: { text: { input: { price: 0.5 } } } },
        { when: { service_tier: { equals: "priority" } }, factor: { text: 2 } },
      ),
    ).toBe(1_000_000);
    expect(await times({ when: { date: { gte: "2027-01-01" } }, factor: { text: 2 } })).toBe(
      2_000_000,
    );
  });

  test("what cannot be told has no price, never a wrong one", async () => {
    const withFactor = (when: unknown, factor: unknown = 2) => ({
      ...usd(1, 4),
      multipliers: [{ when, factor }],
    });
    const output = { price: 4 };
    const unknown = [
      undefined,
      { text: { input: { price: 1 } } },
      // Per character, not per token.
      { text: { input: { price: 15, unit: "character" }, output } },
      {
        text: {
          input: { price: 1, overrides: [{ when: { region: { equals: "eu" } }, price: 2 }] },
          output,
        },
      },
      withFactor({ region: { equals: "eu" } }),
      withFactor({ any: [{ region: { equals: "eu" } }] }),
      withFactor({ date: { from: "2027-01-01" } }),
      withFactor({ utc_hours: { gte: "01:00" } }, { audio: 2 }),
      withFactor({ batch: { equals: false } }),
      { ...usd(1, 4), multipliers: "peak" },
      // A tier with a condition besides the length of the prompt.
      ...[
        { context: { gt: 200_000 }, region: { equals: "eu" } },
        { context: { gt: 1, lt: 2 } },
      ].map((when) => ({
        text: { input: { price: 1, overrides: [{ when, price: 2 }] }, output },
      })),
      // A key nobody knows may be a fee.
      { ...usd(1, 4), request: { price: 1 } },
      { text: { ...usd(1, 4).text, request: { price: 1 } } },
      { text: { input: { price: 1, fee: 2 }, output } },
      {
        text: {
          input: { price: 1, overrides: [{ when: { context: { gt: 9 } }, price: 2, fee: 2 }] },
          output,
        },
      },
      { ...usd(1, 4), multipliers: [{ when: {}, factor: 2, plus: 1 }] },
      withFactor({ utc_hours: { gte: "01:00" } }, { text: 1, request: 5 }),
    ];
    for (const cost of unknown) expect(await priced(cost), JSON.stringify(cost)).toBeUndefined();
    expect(await priced(usd(0, 0))).toMatchObject({ inputUsdMicrosPerMillionTokens: 0 });
    // An image is billed apart: the price of its text alone would be under. A conversation is only text here.
    const withImage = { ...usd(1, 4), image: { output: { price: 30 } } };
    const { catalog } = catalogOf(OPENCODE, () =>
      listing(
        entry("draws", { type: "image", cost: withImage }),
        entry("talks", { cost: withImage }),
      ),
    );
    const { models } = await catalog.list("main", { kind: "all" });
    expect(models.map(({ id, price }) => [id, price !== undefined])).toEqual([
      ["draws", false],
      ["talks", true],
    ]);
  });

  test("a window that starts or ends after the read counts when the price is asked", async () => {
    let time = Date.parse("2027-03-01T23:00:00Z");
    let isDown = false;
    const store = createMemoryModelListStore();
    const windows = (...multipliers: unknown[]) => ({ ...usd(1, 4), multipliers });
    const answer = () =>
      isDown
        ? new Response("", { status: 503 })
        : listing(
            entry("rises", {
              cost: windows({ when: { date: { gte: "2027-03-02" } }, factor: 3 }),
            }),
            entry("discount-ends", {
              cost: windows({ when: { date: { lt: "2027-03-02" } }, factor: 0.5 }),
            }),
            entry("turns-unknown", {
              cost: windows({
                when: { date: { gte: "2027-03-02" }, region: { equals: "eu" } },
                factor: 2,
              }),
            }),
          );
    const first = catalogOf(OPENCODE, answer, { now: () => time, store, ttlMs: 7 * 86_400_000 });
    const priced = async (catalog: typeof first.catalog) =>
      Object.fromEntries(
        (await catalog.list("main")).models.map(({ id, price }) => [
          id,
          price?.inputUsdMicrosPerMillionTokens,
        ]),
      );
    const before = { rises: 1_000_000, "discount-ends": 500_000, "turns-unknown": 1_000_000 };
    const after = { rises: 3_000_000, "discount-ends": 1_000_000, "turns-unknown": undefined };
    expect(await priced(first.catalog)).toEqual(before);
    time = Date.parse("2027-03-02T00:00:00Z");
    // Still fresh: nothing is read again.
    expect(await priced(first.catalog)).toEqual(after);
    expect(first.catalog.pricing("main").costMicros("rises", 1_000_000, 0)).toBe(3_000_000);
    expect(first.calls).toHaveLength(1);
    // Another process, with the source down and the kept list long old.
    isDown = true;
    time = Date.parse("2027-06-01T00:00:00Z");
    const second = catalogOf(OPENCODE, answer, { now: () => time, store });
    expect((await second.catalog.list("main")).isStale).toBe(true);
    expect(await priced(second.catalog)).toEqual(after);
    // What is kept for later never reaches whoever lists.
    expect((await second.catalog.list("main")).models[0]).not.toHaveProperty("laterPrices");
  });

  test("a price is read before anything was listed", async () => {
    const { catalog } = catalogOf(OPENCODE, () => listing(entry("one")));
    const pricing = catalog.pricing("main");
    await pricing.load?.("one");
    expect(pricing.costMicros("one", 1_000_000, 0)).toBe(1_000_000);
  });

  test("a plan that spends balance is declared as paid", async () => {
    const { catalog } = catalogOf(
      { plan: { driver: "opencode", auth: "subscription", apiKey: "key-oc", isCovered: false } },
      () => listing(entry("one")),
    );
    const pricing = catalog.pricing("plan");
    await pricing.load?.("one");
    expect(pricing.costMicros("one", 1_000_000, 0)).toBe(1_000_000);
    expect(catalog.provider("plan", { model: "one" }).isCovered).toBeUndefined();
  });

  test("at an address of your own the list is asked like any other", async () => {
    const own = catalogOf(
      {
        main: {
          driver: "opencode",
          apiKey: "key-own",
          url: "https://gateway.example.com/v1",
          headers: { "x-own": "secret" },
        },
      },
      () => listing(entry("one")),
    );
    await own.catalog.list("main");
    expect(own.calls[0]?.headers).toMatchObject({
      authorization: "Bearer key-own",
      "x-own": "secret",
    });
    const keyless = catalogOf(
      { main: { driver: "opencode", url: "https://gateway.example.com/v1" } },
      () => listing(entry("one")),
    );
    await expect(keyless.catalog.list("main")).rejects.toMatchObject({ code: "not_configured" });
    expect((await keyless.catalog.listAll()).models).toEqual([]);
    expect(keyless.calls).toEqual([]);
    // OpenCode's own address written out is still OpenCode's.
    const written = catalogOf(
      {
        main: {
          driver: "opencode",
          apiKey: "key-oc",
          url: "https://opencode.ai/inference/go/openai/v1/",
        },
      },
      () => listing(entry("one")),
    );
    await written.catalog.list("main");
    expect(written.calls[0]?.headers).toEqual({ accept: "application/json" });
  });

  test("the Go plan has its own list and address, and is covered", async () => {
    const { catalog, calls } = catalogOf(
      {
        paid: { driver: "opencode", apiKey: "key-oc" },
        plan: { driver: "opencode", auth: "subscription", apiKey: "key-oc" },
      },
      (url) =>
        url.pathname.endsWith("/models")
          ? listing(entry(url.pathname.includes("/go/") ? "on-plan" : "per-use"))
          : {
              choices: [{ message: { content: "hi" } }],
              usage: { prompt_tokens: 1_000_000, completion_tokens: 0 },
            },
      { now: () => NOW },
    );
    expect((await catalog.list("paid")).models.map(({ id }) => id)).toEqual(["per-use"]);
    const [onPlan] = (await catalog.list("plan")).models;
    // The list price is still said: what an answer would be worth.
    expect(onPlan).toMatchObject({ id: "on-plan", price: { source: "api" } });
    const ask: CompletionRequest = {
      model: "on-plan",
      system: "s",
      messages: [{ role: "user", content: "q" }],
      schemaName: "answer",
      schema: {},
      maxOutputTokens: 10,
      temperature: 0,
    };
    const plan = catalog.provider("plan", { model: "on-plan" });
    expect(plan.isCovered).toBe(true);
    expect((await plan.complete(ask)).costMicros).toBe(0);
    expect(catalog.pricing("plan").costMicros("on-plan", 1_000_000, 0)).toBe(0);
    expect(catalog.pricing("paid").costMicros("per-use", 1_000_000, 0)).toBe(1_000_000);
    expect(calls.at(-1)?.url).toBe("https://opencode.ai/inference/go/openai/v1/chat/completions");
    expect(() =>
      createModelCatalog({ providers: { other: { driver: "openai", auth: "subscription" } } }),
    ).toThrow("has no subscription");
  });
});

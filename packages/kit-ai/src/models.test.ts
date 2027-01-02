import { describe, expect, test } from "bun:test";
import {
  makerSlug,
  modelFamilies,
  modelFamily,
  modelOptions,
  modelVersion,
  newerModel,
  newestModel,
  prettyModelName,
  type CatalogModel,
} from "./models.ts";

// [id, name, family, version]. Real ids of the providers, as their lists give them.
const IDS: readonly [string, string, string | undefined, string][] = [
  ["claude-fable-5-2", "Claude Fable 5.2", "fable", "5.2"],
  ["claude-opus-5-6", "Claude Opus 5.6", "opus", "5.6"],
  ["claude-opus-5", "Claude Opus 5", "opus", "5"],
  ["claude-opus-4-5@20251101", "Claude Opus 4.5", "opus", "4.5"],
  ["claude-sonnet-4-6", "Claude Sonnet 4.6", "sonnet", "4.6"],
  ["claude-haiku-4-5-20251001", "Claude Haiku 4.5", "haiku", "4.5"],
  ["claude-3-5-sonnet-20241022", "Claude 3.5 Sonnet", "sonnet", "3.5"],
  ["claude-3-haiku-20240307", "Claude 3 Haiku", "haiku", "3"],
  ["gpt-6.3-astra", "GPT-6.3 Astra", "gpt-astra", "6.3"],
  ["gpt-6-luna", "GPT-6 Luna", "gpt-luna", "6"],
  ["gpt-5", "GPT-5", "gpt", "5"],
  ["gpt-5-mini-2025-08-07", "GPT-5 Mini", "gpt-mini", "5"],
  ["gpt-5.4-nano", "GPT-5.4 Nano", "gpt-nano", "5.4"],
  ["gpt-4o", "GPT-4o", "gpt-4o", "4"],
  ["gpt-4o-mini", "GPT-4o Mini", "gpt-4o-mini", "4"],
  ["gpt-4.1-mini", "GPT-4.1 Mini", "gpt-mini", "4.1"],
  ["gpt-4-0613", "GPT-4", "gpt", "4"],
  ["gpt-4-32k", "GPT-4 32K", "gpt", "4"],
  ["gpt-3.5-turbo-0125", "GPT-3.5 Turbo", "gpt-turbo", "3.5"],
  ["o1", "o1", "o1", "1"],
  ["o4-mini-2025-04-16", "o4 Mini", "o4-mini", "4"],
  ["gpt-oss-120b", "GPT-OSS 120B", "gpt-oss", ""],
  ["ft:gpt-4o-mini-2024-07-18:acme::abc123", "GPT-4o Mini (fine-tuned)", "gpt-4o-mini", "4"],
  ["chatgpt-4o-latest", "ChatGPT 4o (latest)", "chatgpt-4o", "4"],
  ["text-embedding-3-large", "Text Embedding 3 Large", "text-embedding-large", "3"],
  ["dall-e-3", "DALL-E 3", "dall-e", "3"],
  ["tts-1-hd", "TTS 1 HD", "tts-hd", "1"],
  ["gemini-2.5-flash", "Gemini 2.5 Flash", "gemini-flash", "2.5"],
  ["gemini-2.5-flash-lite", "Gemini 2.5 Flash Lite", "gemini-flash-lite", "2.5"],
  ["gemini-2.0-flash-001", "Gemini 2.0 Flash", "gemini-flash", "2.0"],
  ["gemini-3.1-pro-preview", "Gemini 3.1 Pro Preview", "gemini-pro", "3.1"],
  ["gemini-2.5-flash-preview-05-20", "Gemini 2.5 Flash Preview", "gemini-flash", "2.5"],
  ["gemma-3-27b-it", "Gemma 3 27B IT", "gemma-it", "3"],
  ["gemma2-9b-it", "Gemma 2 9B IT", "gemma-it", "2"],
  ["llama-3.3-70b-versatile", "Llama 3.3 70B Versatile", "llama-versatile", "3.3"],
  ["llama-3.1-8b-instant", "Llama 3.1 8B Instant", "llama-instant", "3.1"],
  [
    "meta-llama/llama-4-scout-17b-16e-instruct",
    "Llama 4 Scout 17B 16e Instruct",
    "llama-scout-instruct",
    "4",
  ],
  ["qwen/qwen3.8-27b", "Qwen 3.8 27B", "qwen", "3.8"],
  ["qwen3:8b", "Qwen 3 8B", "qwen", "3"],
  ["llama3.2:latest", "Llama 3.2 (latest)", "llama", "3.2"],
  ["deepseek-r1:7b", "DeepSeek R1 7B", "deepseek-r1", ""],
  ["phi4", "Phi 4", "phi", "4"],
  ["nomic-embed-text", "Nomic Embed Text", "nomic-embed-text", ""],
  ["mixtral-8x7b-32768", "Mixtral 8x7B 32768", "mixtral", ""],
  ["mistral-large-latest", "Mistral Large (latest)", "mistral-large", ""],
  ["mistral-large-2411", "Mistral Large", "mistral-large", ""],
  ["mistral-large-4-0", "Mistral Large 4.0", "mistral-large", "4.0"],
  ["ministral-3-8b-25-12", "Ministral 3 8B", "ministral", "3"],
  ["codestral-2508", "Codestral", "codestral", ""],
  ["deepseek-chat", "DeepSeek Chat", "deepseek-chat", ""],
  ["deepseek-v4-pro", "DeepSeek V4 Pro", "deepseek-pro", "4"],
  ["grok-4-1-fast", "Grok 4.1 Fast", "grok-fast", "4.1"],
  ["grok-4.20-0309-reasoning", "Grok 4.20 Reasoning", "grok-reasoning", "4.20"],
  ["grok-code-fast-1", "Grok Code Fast 1", "grok-code-fast", "1"],
  ["openai/gpt-oss-120b:free", "GPT-OSS 120B (free)", "gpt-oss", ""],
  ["~anthropic/claude-sonnet-latest", "Claude Sonnet (latest)", "sonnet", ""],
  ["moonshotai/kimi-k2.5", "Kimi K2.5", "kimi", "2.5"],
  ["z-ai/glm-4.6", "GLM-4.6", "glm", "4.6"],
  ["minimax/minimax-m2.7", "MiniMax M2.7", "minimax", "2.7"],
  ["cohere/command-r-plus-08-2024", "Command R Plus", "command-r-plus", ""],
  ["claude-sonnet-5-6[1m]", "Claude Sonnet 5.6 1M", "sonnet", "5.6"],
];

describe("ids", () => {
  test.each([...IDS])("%s", (id, name, family, version) => {
    expect(prettyModelName(id)).toBe(name);
    expect(modelFamily(id)).toBe(family as string);
    expect(modelVersion(id).join(".")).toBe(version);
  });

  test("an id that is nothing but marks is its own name", () => {
    expect(prettyModelName("-")).toBe("-");
    expect(modelFamily("3")).toBeUndefined();
  });

  test("one slug per company", () => {
    expect(["meta-llama", "Meta", "x-ai", "MistralAI", "~anthropic"].map(makerSlug)).toEqual([
      "meta",
      "meta",
      "xai",
      "mistral",
      "anthropic",
    ]);
  });
});

const model = (id: string, extra: Partial<CatalogModel> = {}): CatalogModel => {
  const maker = extra.maker ?? "anthropic";
  return {
    id,
    provider: "main",
    driver: "anthropic",
    kind: "chat",
    name: prettyModelName(id),
    maker,
    makerName: "Anthropic",
    family: modelFamily(id) as string,
    ...extra,
  };
};

describe("choosing", () => {
  const list = [
    model("claude-opus-4-8", { releasedAt: "2026-05-01T00:00:00Z" }),
    model("claude-opus-5-6", { releasedAt: "2026-12-01T00:00:00Z" }),
    model("claude-opus-5-5", { releasedAt: "2026-09-21T00:00:00Z" }),
    model("claude-opus-6-preview", { releasedAt: "2027-01-01T00:00:00Z" }),
    model("claude-opus-7", { releasedAt: "2027-01-01T00:00:00Z", isDeprecated: true }),
    model("claude-opus-latest", { isAlias: true }),
    model("claude-sonnet-5-6"),
  ];

  test("the newest of a family: no preview, nothing being retired, no moving alias", () => {
    expect(newestModel(list, { family: "opus" })?.id).toBe("claude-opus-5-6");
    expect(newestModel(list, { family: "opus", includePreview: true })?.id).toBe(
      "claude-opus-6-preview",
    );
    expect(newestModel(list, { family: "haiku" })).toBeUndefined();
    expect(newestModel(list, { family: "opus", maker: "meta" })).toBeUndefined();
  });

  test("newest means released last, whatever the numbers look like", () => {
    const grok = [
      model("grok-4.20", { maker: "xai", releasedAt: "2026-03-09T00:00:00Z" }),
      model("grok-4.3", { maker: "xai", releasedAt: "2026-04-30T00:00:00Z" }),
    ];
    expect(newestModel(grok, { family: "grok" })?.id).toBe("grok-4.3");
    // Without dates, the version says.
    const gemini = [
      model("gemini-2.5-flash", { maker: "google" }),
      model("gemini-3-flash", { maker: "google" }),
    ];
    expect(newestModel(gemini, { family: "gemini-flash" })?.id).toBe("gemini-3-flash");
  });

  test("a newer model is offered, never another name of the one in use", () => {
    expect(newerModel(list, "claude-opus-4-8")?.id).toBe("claude-opus-5-6");
    expect(newerModel(list, "claude-opus-5-6")).toBeUndefined();
    // Already gone from the list.
    expect(newerModel(list, "claude-opus-4-1-20250805")).toBeDefined();
    const dated = [
      model("gpt-5", { maker: "openai", releasedAt: "2025-08-05T00:00:00Z" }),
      model("gpt-5-2025-08-07", { maker: "openai", releasedAt: "2025-08-07T00:00:00Z" }),
    ];
    expect(newerModel(dated, "gpt-5")).toBeUndefined();
    expect(newerModel(dated, "gpt-5-2025-08-07")).toBeUndefined();
    const snapshots = [
      model("gpt-4o-2024-08-06", { maker: "openai" }),
      model("gpt-4o-2024-11-20", { maker: "openai" }),
    ];
    expect(newerModel(snapshots, "gpt-4o-2024-08-06")?.id).toBe("gpt-4o-2024-11-20");
    expect(newerModel(snapshots, "gpt-4o-2024-11-20")).toBeUndefined();
  });

  test("families and the options of a picker", () => {
    const families = modelFamilies(list);
    expect(families.map((family) => [family.family, family.newest?.id])).toEqual([
      ["opus", "claude-opus-5-6"],
      ["sonnet", "claude-sonnet-5-6"],
    ]);
    const mixed = [
      model("llama3.2", { maker: "meta", makerName: "Meta" }),
      model("claude-opus-5-6"),
      { ...model("mystery"), maker: undefined, makerName: undefined } as unknown as CatalogModel,
    ];
    const options = modelOptions(mixed);
    expect(options.map((option) => [option.group, option.value])).toEqual([
      ["Anthropic", "claude-opus-5-6"],
      ["Meta", "llama3.2"],
      ["", "mystery"],
    ]);
    expect(options[0]?.keywords).toEqual(["claude-opus-5-6", "anthropic", "opus"]);
    expect(modelOptions(mixed, { groupBy: "family" })[0]?.group).toBe("Llama");
  });
});

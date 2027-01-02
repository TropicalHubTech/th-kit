// How each provider lists its models and how it is talked to. The shapes are the ones each provider documents; every field is
// read only when it is there, so what a provider does not say stays absent.

import { makerName, makerSlug, modelFamily, prettyModelName } from "./models.ts";
import type { CatalogModel, ModelCapabilities, ModelKind } from "./models.ts";
import type { ModelPrice } from "./pricing.ts";
import { AiProviderError } from "./types.ts";

export type ProviderDriver =
  | "anthropic"
  | "claude-subscription"
  | "openai"
  | "openrouter"
  | "gemini"
  | "groq"
  | "mistral"
  | "deepseek"
  | "xai"
  | "opencode"
  | "ollama"
  | "openai-compatible";

/** A model as read from the provider: `price` only when the API says it. */
export type ListedModel = Omit<CatalogModel, "provider" | "driver" | "price"> & {
  price?: ModelPrice;
  /**
   * What `price` becomes from each later day (`YYYY-MM-DD`, UTC) on which the API says it changes, oldest first; no price
   * where it cannot be told. Kept with the list, so that an old one never charges yesterday's price.
   */
  laterPrices?: readonly { from: string; price?: ModelPrice | undefined }[];
};

export interface DriverSpec {
  /** The base address, up to the version. */
  url: string | undefined;
  /** The address of the plan's list and calls, for a driver that also has a subscription. */
  subscriptionUrl?: string;
  /** The key the calls need. */
  needsKey: boolean;
  /** The list at the driver's own addresses is public: it is read without the key or your headers. */
  hasPublicList?: boolean;
  /** How the OpenAI dialect of this provider differs; absent for the two that do not speak it. */
  chat?: {
    format?: "json_schema" | "json_object" | "auto";
    maxTokensField?: "max_completion_tokens";
    omitTemperature?: boolean;
    /** Sends the gateway's `reasoning: { enabled: false }`, which other servers refuse as an unknown field. */
    disablesReasoning?: boolean;
  };
}

export const DRIVERS: Readonly<Record<ProviderDriver, DriverSpec>> = {
  anthropic: { url: "https://api.anthropic.com/v1", needsKey: true },
  "claude-subscription": { url: undefined, needsKey: true },
  openai: {
    url: "https://api.openai.com/v1",
    needsKey: true,
    chat: { format: "auto", maxTokensField: "max_completion_tokens", omitTemperature: true },
  },
  openrouter: {
    url: "https://openrouter.ai/api/v1",
    needsKey: true,
    chat: { disablesReasoning: true },
  },
  gemini: {
    url: "https://generativelanguage.googleapis.com/v1beta",
    needsKey: true,
    chat: { format: "auto" },
  },
  groq: {
    url: "https://api.groq.com/openai/v1",
    needsKey: true,
    chat: { format: "auto", maxTokensField: "max_completion_tokens" },
  },
  mistral: { url: "https://api.mistral.ai/v1", needsKey: true, chat: { format: "auto" } },
  deepseek: { url: "https://api.deepseek.com", needsKey: true, chat: { format: "json_object" } },
  xai: { url: "https://api.x.ai/v1", needsKey: true, chat: { format: "auto" } },
  opencode: {
    url: "https://opencode.ai/inference/openai/v1",
    subscriptionUrl: "https://opencode.ai/inference/go/openai/v1",
    needsKey: true,
    hasPublicList: true,
    chat: { format: "auto" },
  },
  ollama: { url: "http://localhost:11434/v1", needsKey: false, chat: { format: "auto" } },
  "openai-compatible": { url: undefined, needsKey: false, chat: { format: "auto" } },
};

export interface ListContext {
  driver: ProviderDriver;
  url: string;
  apiKey: string | undefined;
  headers: Record<string, string> | undefined;
  fetch: typeof fetch;
  /** The whole listing, every page of it. */
  timeoutMs: number;
  /** Most bytes read, every page together. */
  maxBytes: number;
  /** When the list is read (epoch milliseconds): the day `price` is of, for a price that changes with the date. */
  now: number;
}

const MAX_PAGES = 100;

type Json = Record<string, unknown>;
const record = (value: unknown): Json =>
  typeof value === "object" && value !== null ? (value as Json) : {};
const text = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
const positive = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;
const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];

const invalid = (what: string) => new AiProviderError("invalid_response", `model list: ${what}`);

/** One GET of the list. Only the status goes into an error: a body may quote the request. */
async function request(
  context: ListContext,
  url: string,
  headers: Record<string, string>,
  signal: AbortSignal,
  budget: { bytes: number },
): Promise<unknown> {
  let response: Response;
  try {
    response = await context.fetch(url, {
      headers: { accept: "application/json", ...headers, ...context.headers },
      signal,
      // A redirect could carry the key to another host.
      redirect: "error",
    });
  } catch (error) {
    throw failure(signal, error);
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    const { status } = response;
    // Some answer 400 to a bad key.
    const code = status === 400 || status === 401 || status === 403 ? "refused" : "unavailable";
    throw new AiProviderError(code, `model list ${status}`);
  }
  const chunks: Uint8Array[] = [];
  try {
    for await (const chunk of response.body ?? []) {
      budget.bytes -= chunk.byteLength;
      if (budget.bytes < 0) throw invalid("too large");
      chunks.push(chunk);
    }
  } catch (error) {
    if (error instanceof AiProviderError) throw error;
    throw failure(signal, error);
  }
  try {
    return JSON.parse(new TextDecoder().decode(concat(chunks)));
  } catch {
    throw invalid("not JSON");
  }
}

const failure = (signal: AbortSignal, cause: unknown) =>
  new AiProviderError(
    signal.aborted ? "timeout" : "unavailable",
    signal.aborted ? "model list timeout" : "model list unreachable",
    { cause },
  );

function concat(chunks: readonly Uint8Array[]): Uint8Array {
  const all = new Uint8Array(chunks.reduce((total, chunk) => total + chunk.byteLength, 0));
  let offset = 0;
  for (const chunk of chunks) {
    all.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return all;
}

interface Page {
  items: unknown[];
  /** The address of the next page. */
  next: string | undefined;
}

const itemsOf = (value: unknown): unknown[] => {
  if (Array.isArray(value)) return value;
  throw invalid("no array of models");
};

const withQuery = (url: string, query: Record<string, string>): string => {
  const result = new URL(url);
  for (const [name, value] of Object.entries(query)) result.searchParams.set(name, value);
  return result.href;
};

interface Source {
  first: string;
  headers: Record<string, string>;
  page(body: unknown, url: string): Page;
  read(item: Json): ListedModel | null;
}

/** Every model of the list, all pages. */
export async function listFrom(context: ListContext): Promise<ListedModel[]> {
  const source = sourceOf(context);
  const signal = AbortSignal.timeout(context.timeoutMs);
  const budget = { bytes: context.maxBytes };
  const models = new Map<string, ListedModel>();
  const seen = new Set<string>();
  const origin = new URL(source.first).origin;
  let url: string | undefined = source.first;
  while (url !== undefined) {
    if (seen.has(url) || seen.size >= MAX_PAGES) throw invalid("pages do not end");
    // The key goes to the declared address only, whatever a page says the next one is.
    if (new URL(url).origin !== origin) throw invalid("the next page is on another host");
    seen.add(url);
    const page: Page = source.page(
      await request(context, url, source.headers, signal, budget),
      url,
    );
    for (const item of page.items) {
      const model = source.read(record(item));
      if (model) models.set(model.id, model);
    }
    url = page.next;
  }
  return [...models.values()];
}

// Ids of models that do not converse, for a provider that does not say what a model does.
const KIND_MARKS: readonly [RegExp, ModelKind][] = [
  [/embed|(^|[-/])(bge|e5)([-:]|$)/, "embedding"],
  [/rerank/, "rerank"],
  [/moderation|guard/, "moderation"],
  [/whisper|transcribe|tts|speech|audio|realtime|voice|(^|-)(live|asr)(-|$)|lyria/, "audio"],
  [/dall-e|image|imagine|banana/, "image"],
  [/sora|video|(^|-)veo(-|$)/, "video"],
  [/(^|-)(ocr|decision)(-|$)/, "other"],
];

/** What a model does, judged by its id: used only where the API says nothing. */
export function kindFromId(id: string): ModelKind {
  const name = id.toLowerCase();
  return KIND_MARKS.find(([mark]) => mark.test(name))?.[1] ?? "chat";
}

interface Described {
  id: string;
  kind: ModelKind;
  name?: string | undefined;
  maker?: string | undefined;
  makerName?: string | undefined;
  family?: string | undefined;
  releasedAt?: string | undefined;
  contextWindow?: number | undefined;
  maxOutput?: number | undefined;
  capabilities?: ModelCapabilities | undefined;
  price?: ModelPrice | undefined;
  laterPrices?: ListedModel["laterPrices"] | undefined;
  isDeprecated?: boolean | undefined;
  isAlias?: boolean | undefined;
  aliases?: readonly string[] | undefined;
}

function describe(found: Described): ListedModel {
  const maker = found.maker === undefined ? undefined : makerSlug(found.maker);
  const all: Record<string, unknown> = {
    ...found,
    name: found.name ?? prettyModelName(found.id),
    maker,
    makerName: maker === undefined ? undefined : (found.makerName ?? makerName(maker)),
    family: "family" in found ? found.family : modelFamily(found.id),
    isAlias: found.isAlias || found.id.endsWith("-latest") || undefined,
    isDeprecated: found.isDeprecated || undefined,
    capabilities:
      found.capabilities && Object.keys(found.capabilities).length > 0
        ? found.capabilities
        : undefined,
    aliases: found.aliases?.length ? found.aliases : undefined,
  };
  return Object.fromEntries(
    Object.entries(all).filter(([, value]) => value !== undefined),
  ) as unknown as ListedModel;
}

/** A date from Unix seconds or an ISO string; the epoch means unknown. */
function dateOf(value: unknown): string | undefined {
  const time =
    typeof value === "number" ? value * 1000 : typeof value === "string" ? Date.parse(value) : 0;
  return Number.isFinite(time) && time > 86_400_000 ? new Date(time).toISOString() : undefined;
}

/** Only the fields the API gave: `false` is a fact, absence is not. */
function capabilities(found: {
  [Key in keyof ModelCapabilities]-?: ModelCapabilities[Key] | undefined;
}): ModelCapabilities {
  return Object.fromEntries(
    Object.entries(found).filter(([, value]) => value !== undefined),
  ) as ModelCapabilities;
}

const NO_CAPABILITIES = {
  vision: undefined,
  pdf: undefined,
  tools: undefined,
  structuredOutput: undefined,
  reasoning: undefined,
  effort: undefined,
};

const isSupported = (value: unknown): boolean | undefined => {
  const supported = record(value).supported;
  return typeof supported === "boolean" ? supported : undefined;
};

const takes = (modalities: unknown, kind: string): boolean | undefined =>
  Array.isArray(modalities) ? modalities.includes(kind) : undefined;

const maker = (id: string): string | undefined =>
  id.includes("/") ? id.slice(0, id.indexOf("/")) : undefined;

// `GET /v1/models`, cursor in `after_id`.
function anthropic(context: ListContext): Source {
  const first = withQuery(`${context.url}/models`, { limit: "1000" });
  return {
    first,
    headers: { "x-api-key": context.apiKey ?? "", "anthropic-version": "2023-06-01" },
    page(body) {
      const { data, has_more: hasMore, last_id: last } = record(body);
      const cursor = text(last);
      return {
        items: itemsOf(data),
        next: hasMore === true && cursor ? withQuery(first, { after_id: cursor }) : undefined,
      };
    },
    read(item) {
      const id = text(item.id);
      if (!id) return null;
      const can = record(item.capabilities);
      const effort = record(can.effort);
      const levels = ["low", "medium", "high", "xhigh", "max"].filter((level) =>
        isSupported(effort[level]),
      );
      const lifecycle = text(item.lifecycle);
      return describe({
        id,
        kind: "chat",
        name: text(item.display_name),
        maker: "anthropic",
        // `line` is the family; the API says not to infer one from the id. An answer without the field is older than it.
        ...("line" in item ? { family: text(item.line) } : {}),
        releasedAt: dateOf(item.created_at),
        contextWindow: positive(item.max_input_tokens),
        maxOutput: positive(item.max_tokens),
        capabilities: capabilities({
          ...NO_CAPABILITIES,
          vision: isSupported(can.image_input),
          pdf: isSupported(can.pdf_input),
          structuredOutput: isSupported(can.structured_outputs),
          reasoning: isSupported(can.thinking),
          effort: levels.length > 0 ? levels : undefined,
        }),
        isDeprecated: lifecycle !== undefined && lifecycle !== "active",
      });
    },
  };
}

/** A price in US dollars per token, as a string. Negative means the model has no fixed price. */
const perMillion = (value: unknown): number | undefined => {
  const dollars = typeof value === "string" && value !== "" ? Number(value) : Number.NaN;
  return Number.isFinite(dollars) && dollars >= 0 ? Math.round(dollars * 1e12) : undefined;
};

/** The base price and, from its conditional prices, the dearest of each: a ceiling must not be under what may be charged. */
function openrouterPrice(pricing: Json): ModelPrice | undefined {
  let input = perMillion(pricing.prompt);
  let output = perMillion(pricing.completion);
  // A fee per request is not a price per token: better unknown than under.
  if (input === undefined || output === undefined || Number(pricing.request ?? 0) > 0)
    return undefined;
  let over: number | undefined;
  let longInput = 0;
  let longOutput = 0;
  for (const entry of Array.isArray(pricing.overrides) ? pricing.overrides : []) {
    const rule = record(entry);
    const threshold = positive(rule.min_prompt_tokens);
    if (threshold === undefined) {
      input = Math.max(input, perMillion(rule.prompt) ?? 0);
      output = Math.max(output, perMillion(rule.completion) ?? 0);
    } else {
      over = Math.min(over ?? threshold, threshold);
      longInput = Math.max(longInput, perMillion(rule.prompt) ?? 0);
      longOutput = Math.max(longOutput, perMillion(rule.completion) ?? 0);
    }
  }
  return tieredPrice(input, output, over, longInput, longOutput);
}

/** A price with, over a prompt length, one dearer tier: never under the base one. */
function tieredPrice(
  input: number,
  output: number,
  over: number | undefined,
  longInput: number,
  longOutput: number,
): ModelPrice {
  return {
    inputUsdMicrosPerMillionTokens: input,
    outputUsdMicrosPerMillionTokens: output,
    ...(over === undefined
      ? {}
      : {
          longContext: {
            overInputTokens: over,
            inputUsdMicrosPerMillionTokens: Math.max(input, longInput),
            outputUsdMicrosPerMillionTokens: Math.max(output, longOutput),
          },
        }),
  };
}

const MODALITY_KINDS: readonly [string, ModelKind][] = [
  ["text", "chat"],
  ["embeddings", "embedding"],
  ["image", "image"],
  ["audio", "audio"],
  ["speech", "audio"],
  ["transcription", "audio"],
  ["video", "video"],
  ["rerank", "rerank"],
];

const kindFromOutput = (modalities: unknown): ModelKind | undefined => {
  if (!Array.isArray(modalities) || modalities.length === 0) return undefined;
  return MODALITY_KINDS.find(([name]) => modalities.includes(name))?.[1] ?? "other";
};

// `GET /api/v1/models`, pages in `links.next`; without `output_modalities=all` only text models come.
function openrouter(context: ListContext): Source {
  return {
    first: withQuery(`${context.url}/models`, { output_modalities: "all", limit: "1000" }),
    headers: bearer(context),
    page(body, url) {
      const { data, links } = record(body);
      const next = text(record(links).next);
      return { items: itemsOf(data), next: next ? new URL(next, url).href : undefined };
    },
    read(item) {
      const id = text(item.id);
      if (!id) return null;
      const architecture = record(item.architecture);
      const parameters = strings(item.supported_parameters);
      const author = maker(id);
      // Names come as "Maker: Model".
      const named = text(item.name);
      const split = named?.match(/^([^:]{1,40}): (.+)$/);
      const top = record(item.top_provider);
      return describe({
        id,
        kind: kindFromOutput(architecture.output_modalities) ?? kindFromId(id),
        name: split?.[2] ?? named,
        maker: author,
        makerName: split?.[1],
        releasedAt: dateOf(item.created),
        contextWindow: positive(item.context_length),
        maxOutput: positive(top.max_completion_tokens),
        capabilities: capabilities({
          ...NO_CAPABILITIES,
          vision: takes(architecture.input_modalities, "image"),
          pdf: takes(architecture.input_modalities, "file"),
          ...(parameters.length > 0
            ? {
                tools: parameters.includes("tools"),
                structuredOutput: parameters.includes("structured_outputs"),
                reasoning: parameters.includes("reasoning"),
              }
            : {}),
        }),
        price: openrouterPrice(record(item.pricing)),
        isDeprecated: text(item.expiration_date) !== undefined,
        isAlias: id.startsWith("~") || item.alias_target !== undefined,
      });
    },
  };
}

// `GET /v1beta/models`, cursor in `pageToken`. The chat of Gemini is on its OpenAI-compatible address, listed apart.
function gemini(context: ListContext): Source {
  const first = withQuery(`${context.url}/models`, { pageSize: "1000" });
  return {
    first,
    headers: { "x-goog-api-key": context.apiKey ?? "" },
    page(body) {
      const { models, nextPageToken } = record(body);
      const token = text(nextPageToken);
      return {
        items: itemsOf(models),
        next: token ? withQuery(first, { pageToken: token }) : undefined,
      };
    },
    read(item) {
      const id = text(item.name)?.replace(/^models\//, "");
      if (!id) return null;
      const methods = strings(item.supportedGenerationMethods);
      const kind: ModelKind =
        methods.length === 0 || methods.includes("generateContent")
          ? kindFromId(id)
          : methods.some((method) => method.startsWith("embed"))
            ? "embedding"
            : methods.includes("bidiGenerateContent")
              ? "audio"
              : kindFromId(id) === "chat"
                ? "other"
                : kindFromId(id);
      return describe({
        id,
        kind,
        name: text(item.displayName),
        maker: "google",
        contextWindow: positive(item.inputTokenLimit),
        maxOutput: positive(item.outputTokenLimit),
        capabilities: capabilities({
          ...NO_CAPABILITIES,
          reasoning: typeof item.thinking === "boolean" ? item.thinking : undefined,
        }),
      });
    },
  };
}

// xAI's `GET /v1/language-models`: the chat models, with their prices in US cents per 100 million tokens.
function xai(context: ListContext): Source {
  const cents = (value: unknown): number | undefined =>
    typeof value === "number" && value >= 0 ? Math.round(value * 100) : undefined;
  return {
    first: `${context.url}/language-models`,
    headers: bearer(context),
    page: (body) => ({ items: itemsOf(record(body).models), next: undefined }),
    read(item) {
      const id = text(item.id);
      if (!id) return null;
      const input = cents(item.prompt_text_token_price);
      const output = cents(item.completion_text_token_price);
      const threshold = positive(item.long_context_threshold);
      const price =
        input === undefined || output === undefined
          ? undefined
          : {
              inputUsdMicrosPerMillionTokens: input,
              outputUsdMicrosPerMillionTokens: output,
              ...(threshold === undefined
                ? {}
                : {
                    // Zero means the standard price goes on. The long price applies AT the threshold.
                    longContext: {
                      overInputTokens: threshold - 1,
                      inputUsdMicrosPerMillionTokens:
                        cents(item.prompt_text_token_price_long_context) || input,
                      outputUsdMicrosPerMillionTokens:
                        cents(item.completion_text_token_price_long_context) || output,
                    },
                  }),
            };
      const levels = strings(record(item.capabilities).reasoning_effort);
      return describe({
        id,
        kind: kindFromOutput(item.output_modalities) ?? "chat",
        maker: "xai",
        releasedAt: dateOf(item.created),
        capabilities: capabilities({
          ...NO_CAPABILITIES,
          vision: takes(item.input_modalities, "image"),
          effort: levels.length > 0 ? levels : undefined,
        }),
        price,
        aliases: strings(item.aliases),
      });
    },
  };
}

const amount = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;

/** Whether a price says nothing besides what the kit reads: a key it does not know may be a fee. */
const hasOnly = (value: unknown, ...keys: string[]): boolean =>
  Object.keys(record(value)).every((key) => keys.includes(key));

const MEDIA = ["text", "audio", "image", "video"];

const PLAIN_TIERS: unknown[] = [undefined, "default", "standard", "auto"];

/** A condition a plain call never meets: it asks for no batch and no service tier. */
const isNeverAsked = ([name, condition]: [string, unknown]): boolean =>
  (name === "batch" && record(condition).equals === true) ||
  (name === "service_tier" && !PLAIN_TIERS.includes(record(condition).equals));

/** Only days and hours, also grouped by `any` and `all`: the price moves during the day. */
const isByTheClock = (when: Json): boolean =>
  Object.entries(when).every(
    ([name, value]) =>
      name === "utc_days" ||
      name === "utc_hours" ||
      ((name === "any" || name === "all") &&
        Array.isArray(value) &&
        value.every((one) => isByTheClock(record(one)))),
  );

const isDay = (value: unknown): boolean =>
  value === undefined || (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value));

/** Whether today is inside a window of dates (from `gte`, before `lt`); undefined when it is not one. */
function isWithin(window: unknown, today: string): boolean | undefined {
  if (window === undefined) return true;
  const { gte, lt, ...others } = record(window);
  if (Object.keys(others).length > 0 || !isDay(gte) || !isDay(lt) || (gte ?? lt) === undefined)
    return undefined;
  return (
    (gte === undefined || today >= (gte as string)) && (lt === undefined || today < (lt as string))
  );
}

/**
 * What a plain call pays over the list price today, or undefined when that cannot be told. A price that changes with the hour
 * counts at its dearer value.
 */
function factorOn(multipliers: unknown, today: string): number | undefined {
  if (multipliers === undefined) return 1;
  if (!Array.isArray(multipliers)) return undefined;
  let total = 1;
  for (const entry of multipliers) {
    const { when, factor } = record(entry);
    if (typeof when !== "object" || when === null) return undefined;
    const { date, ...others } = when as Json;
    if (Object.entries(others).some(isNeverAsked)) continue;
    const isOn = isWithin(date, today);
    if (isOn === false) continue;
    const value = amount(typeof factor === "number" ? factor : record(factor).text);
    const isRead = hasOnly(entry, "when", "factor") && hasOnly(factor, ...MEDIA);
    if (!isRead || isOn === undefined || value === undefined || !isByTheClock(others))
      return undefined;
    total *= Object.keys(others).length > 0 ? Math.max(1, value) : value;
  }
  return total;
}

/** One side of a price, in US dollars per million tokens, with its dearer tiers by prompt length. */
function tokenSide(value: unknown) {
  const { price, unit, overrides = [] } = record(value);
  const base = amount(price);
  // A side with a unit is priced by something else: character, second, image.
  if (base === undefined || unit !== undefined || !Array.isArray(overrides)) return undefined;
  if (!hasOnly(value, "price", "unit", "cache", "overrides")) return undefined;
  let over: number | undefined;
  let long = base;
  for (const entry of overrides) {
    const rule = record(entry);
    const { context, ...others } = record(rule.when);
    const { gt, ...rest } = record(context);
    const threshold = positive(gt);
    const dearer = amount(rule.price);
    // Only the length of the prompt is a condition the kit can apply.
    if (
      !hasOnly(entry, "when", "price", "cache") ||
      threshold === undefined ||
      dearer === undefined ||
      Object.keys({ ...others, ...rest }).length > 0
    )
      return undefined;
    over = Math.min(over ?? threshold, threshold);
    long = Math.max(long, dearer);
  }
  return { base, over, long };
}

function opencodePrice(cost: unknown, today: string): ModelPrice | undefined {
  const { text: tokens, multipliers } = record(cost);
  if (!hasOnly(cost, ...MEDIA, "multipliers") || !hasOnly(tokens, "input", "output"))
    return undefined;
  const input = tokenSide(record(tokens).input);
  const output = tokenSide(record(tokens).output);
  const times = factorOn(multipliers, today);
  if (!input || !output || times === undefined) return undefined;
  const micros = (dollars: number) => Math.round(dollars * times * 1e6);
  const over = Math.min(
    input.over ?? Number.POSITIVE_INFINITY,
    output.over ?? Number.POSITIVE_INFINITY,
  );
  return tieredPrice(
    micros(input.base),
    micros(output.base),
    Number.isFinite(over) ? over : undefined,
    micros(input.long),
    micros(output.long),
  );
}

/** The days after `today` on which a window of dates of the price starts or ends. */
function turnsAfter(multipliers: unknown, today: string): string[] {
  const days = (Array.isArray(multipliers) ? multipliers : []).flatMap((entry) => {
    const { gte, lt } = record(record(record(entry).when).date);
    return [gte, lt];
  });
  return [...new Set(days)]
    .filter((day): day is string => typeof day === "string" && day > today)
    .toSorted();
}

const OPENCODE_KINDS: Record<string, ModelKind> = {
  chat: "chat",
  embedding: "embedding",
  image: "image",
  video: "video",
  speech: "audio",
  transcription: "audio",
  realtime: "audio",
  rerank: "rerank",
  moderation: "moderation",
  decision: "other",
};

// OpenCode's `GET /models`, of pay per use and of the Go plan: price, type, release date and maker come in fields of its own.
// `created` is not the release. At OpenCode's addresses it is public, and the context carries no key.
function opencode(context: ListContext): Source {
  const today = new Date(context.now).toISOString().slice(0, 10);
  return {
    first: `${context.url}/models`,
    headers: bearer(context),
    page: (body) => ({ items: itemsOf(record(body).data), next: undefined }),
    read(item) {
      const id = text(item.id);
      if (!id) return null;
      const type = text(item.type);
      const can = record(item.capabilities);
      const limit = record(item.limit);
      const { input } = record(item.modalities);
      const takesIn = Array.isArray(input) ? strings(input) : undefined;
      const levels = strings(record(can.reasoning).effort);
      const kind =
        type === undefined
          ? kindFromId(id)
          : Object.hasOwn(OPENCODE_KINDS, type)
            ? (OPENCODE_KINDS[type] as ModelKind)
            : "other";
      // A picture, a video or a voice is billed apart: the price of its text alone would be under.
      const isPartOfTheBill =
        ["image", "video", "audio"].includes(kind) &&
        ["image", "video", "audio"].some((medium) => medium in record(item.cost));
      const priceOn = (day: string) =>
        isPartOfTheBill ? undefined : opencodePrice(item.cost, day);
      const later = turnsAfter(record(item.cost).multipliers, today).map((from) => ({
        from,
        price: priceOn(from),
      }));
      return describe({
        id,
        kind,
        name: text(item.name),
        maker: maker(text(item.canonical_id) ?? ""),
        releasedAt: dateOf(item.release_date),
        contextWindow: positive(limit.context),
        maxOutput: positive(limit.output),
        capabilities: capabilities({
          ...NO_CAPABILITIES,
          vision: takesIn?.some((mime) => mime.startsWith("image")),
          pdf: takesIn?.some((mime) => mime.endsWith("pdf")),
          tools: isSupported(can.tools),
          structuredOutput:
            typeof can.structured_output === "boolean" ? can.structured_output : undefined,
          reasoning: isSupported(can.reasoning),
          effort: levels.length > 0 ? levels : undefined,
        }),
        price: priceOn(today),
        laterPrices: later.length > 0 ? later : undefined,
      });
    },
  };
}

const bearer = (context: ListContext): Record<string, string> =>
  context.apiKey ? { authorization: `Bearer ${context.apiKey}` } : {};

/** Who made a model of a provider whose list has no such thing in the id. */
function makerOf(
  driver: ProviderDriver,
  id: string,
  owner: string | undefined,
): string | undefined {
  if (driver === "openai" || driver === "deepseek") return driver;
  if (maker(id)) return maker(id);
  // Groq and Mistral say who owns each model; a local server's owner is a user name.
  if (driver === "groq" || driver === "mistral")
    return owner ?? (driver === "mistral" ? driver : undefined);
  return undefined;
}

// `GET /models` of the OpenAI dialect (OpenAI, Groq, Mistral, DeepSeek, Ollama and any compatible server), with whatever
// else each one says about a model. OpenAI pages it with `after`.
function compatible(context: ListContext): Source {
  const first = `${context.url}/models`;
  const { driver } = context;
  return {
    first,
    headers: bearer(context),
    page(body) {
      const { data, has_more: hasMore, last_id: last } = record(body);
      const cursor = text(last);
      return {
        items: itemsOf(Array.isArray(body) ? body : data),
        next: hasMore === true && cursor ? withQuery(first, { after: cursor }) : undefined,
      };
    },
    read(item) {
      const id = text(item.id);
      if (!id) return null;
      const can = record(item.capabilities);
      const flag = (name: string) =>
        typeof can[name] === "boolean" ? (can[name] as boolean) : undefined;
      // Mistral says what each model does.
      const said: ModelKind | undefined =
        flag("completion_chat") === undefined
          ? kindFromOutput(item.output_modalities)
          : flag("completion_chat")
            ? "chat"
            : flag("embedding")
              ? "embedding"
              : flag("audio_transcription") || flag("audio_speech")
                ? "audio"
                : flag("moderation")
                  ? "moderation"
                  : "other";
      const levels = strings(record(item.effort).supported_levels);
      const owner = text(item.owned_by);
      return describe({
        id,
        kind: said ?? kindFromId(id),
        // Mistral's `name` is often the id itself.
        name: [text(item.display_name), text(item.name)].find((name) => name && name !== id),
        maker: makerOf(driver, id, owner === "system" ? undefined : owner),
        // Mistral's `created` is not the release, and Ollama's is when the file changed.
        releasedAt:
          driver === "mistral"
            ? dateOf(item.released_at)
            : driver === "ollama"
              ? undefined
              : dateOf(item.created),
        contextWindow: positive(
          item.context_window ?? item.context_length ?? item.max_context_length,
        ),
        maxOutput: positive(item.max_output_tokens ?? item.max_completion_tokens),
        capabilities: capabilities({
          ...NO_CAPABILITIES,
          vision: flag("vision") ?? takes(item.input_modalities, "image"),
          tools: flag("function_calling"),
          reasoning: flag("reasoning"),
          effort: levels.length > 0 ? levels : undefined,
        }),
        isDeprecated:
          item.active === false ||
          text(item.shutdown_date) !== undefined ||
          text(item.deprecation) !== undefined,
        aliases: strings(item.aliases),
      });
    },
  };
}

function sourceOf(context: ListContext): Source {
  if (context.driver === "anthropic") return anthropic(context);
  if (context.driver === "openrouter") return openrouter(context);
  if (context.driver === "gemini") return gemini(context);
  if (context.driver === "xai") return xai(context);
  if (context.driver === "opencode") return opencode(context);
  return compatible(context);
}

// What a listed model is, and what can be done with a list: a readable name when the provider gives none, the family, the
// newest of a family and the options of a picker. Pure functions of the data: safe in a browser, no table of models.

import type { ModelPrice } from "./pricing.ts";

export type ModelKind =
  | "chat"
  | "embedding"
  | "image"
  | "audio"
  | "video"
  | "moderation"
  | "rerank"
  | "other";

/** Only what the provider's API says: an absent field is unknown, not false. */
export interface ModelCapabilities {
  vision?: boolean;
  pdf?: boolean;
  tools?: boolean;
  structuredOutput?: boolean;
  reasoning?: boolean;
  /** The effort levels the model accepts. */
  effort?: readonly string[];
}

/** Where a price came from: you, the provider's model API, or the kit's table of known prices. */
export type PriceSource = "project" | "api" | "kit";

export interface CatalogPrice extends ModelPrice {
  source: PriceSource;
}

/** One model of one declared provider. JSON: it can go to a browser as it is. */
export interface CatalogModel {
  /** The exact id to call. */
  id: string;
  /** The name you gave the provider. */
  provider: string;
  /** The driver of the provider. */
  driver: string;
  kind: ModelKind;
  /** For people: the provider's name for it, or one made from the id. */
  name: string;
  /** Who made the model (`anthropic`, `meta`), which on an aggregator is not the provider. */
  maker?: string;
  makerName?: string;
  /** What the provider says (Anthropic's `opus`), or the id without its versions and dates (`gpt-mini`). */
  family?: string;
  /** Release date (ISO 8601). */
  releasedAt?: string;
  contextWindow?: number;
  maxOutput?: number;
  capabilities?: ModelCapabilities;
  price?: CatalogPrice;
  /** The provider is retiring it. */
  isDeprecated?: boolean;
  /** An id that moves to another model by itself (`-latest`). */
  isAlias?: boolean;
  /** Other ids the provider takes for this model. */
  aliases?: readonly string[];
}

const MAKER_NAMES: Record<string, string> = {
  ai21: "AI21",
  alibaba: "Alibaba",
  allenai: "Allen AI",
  amazon: "Amazon",
  anthropic: "Anthropic",
  arcee: "Arcee AI",
  baai: "BAAI",
  baidu: "Baidu",
  bytedance: "ByteDance",
  cohere: "Cohere",
  deepseek: "DeepSeek",
  google: "Google",
  ibm: "IBM",
  inception: "Inception",
  liquid: "Liquid AI",
  meta: "Meta",
  microsoft: "Microsoft",
  minimax: "MiniMax",
  mistral: "Mistral AI",
  moonshot: "Moonshot AI",
  nousresearch: "Nous Research",
  nvidia: "NVIDIA",
  openai: "OpenAI",
  openrouter: "OpenRouter",
  perplexity: "Perplexity",
  qwen: "Qwen",
  stepfun: "StepFun",
  tencent: "Tencent",
  voyageai: "Voyage AI",
  xai: "xAI",
  zai: "Z.ai",
};

// The same company under the ids different catalogs use for it.
const MAKER_ALIASES: Record<string, string> = {
  ai2: "allenai",
  "arcee-ai": "arcee",
  "bytedance-seed": "bytedance",
  cohereforai: "cohere",
  "deepseek-ai": "deepseek",
  "ibm-granite": "ibm",
  "meta-llama": "meta",
  metaai: "meta",
  minimaxai: "minimax",
  mistralai: "mistral",
  moonshotai: "moonshot",
  "stepfun-ai": "stepfun",
  "x-ai": "xai",
  "z-ai": "zai",
  "zai-org": "zai",
  zhipuai: "zai",
};

/** One slug per company: `meta-llama` and `Meta` are `meta`. */
export function makerSlug(value: string): string {
  const slug = value.trim().toLowerCase().replace(/^~/, "").replace(/\s+/g, "-");
  return Object.hasOwn(MAKER_ALIASES, slug) ? (MAKER_ALIASES[slug] as string) : slug;
}

/** The name of a company for people. */
export function makerName(slug: string): string {
  return Object.hasOwn(MAKER_NAMES, slug) ? (MAKER_NAMES[slug] as string) : titled(slug);
}

// How words are written. Casing only: nothing here says which models exist.
const WORDS: Record<string, string> = {
  ai: "AI",
  ai21: "AI21",
  api: "API",
  asr: "ASR",
  bge: "BGE",
  chatgpt: "ChatGPT",
  dall: "DALL",
  deepseek: "DeepSeek",
  ernie: "ERNIE",
  glm: "GLM",
  gpt: "GPT",
  hd: "HD",
  ibm: "IBM",
  it: "IT",
  lfm: "LFM",
  llava: "LLaVA",
  mimo: "MiMo",
  minimax: "MiniMax",
  moe: "MoE",
  ocr: "OCR",
  olmo: "OLMo",
  openai: "OpenAI",
  oss: "OSS",
  rag: "RAG",
  smollm: "SmolLM",
  tts: "TTS",
  vl: "VL",
};

const titled = (word: string): string => {
  if (Object.hasOwn(WORDS, word)) return WORDS[word] as string;
  return word.charAt(0).toUpperCase() + word.slice(1);
};

const SIZE = /^(\d+(\.\d+)?|\d+x\d+)[bkm]$/;
const VERSION = /^\d+(\.\d+)*$/;
/** `v3`, `k2.5`, `m2`: a generation written with a letter. */
const LETTER_VERSION = /^[vkm]\d+(\.\d+)?$/;
/** `qwen3`, `llama3.2`: a name with its version glued to it. */
const GLUED = /^([a-z]{3,})(\d+(?:\.\d+)?)$/;
const RELEASE_TAGS = new Set(["latest", "preview", "exp", "experimental", "beta", "stable"]);

/** A four-digit date (`2411` year and month, `0613` month and day). */
const isShortDate = (token: string): boolean =>
  /^2[3-9](0[1-9]|1[0-2])$/.test(token) || /^(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])$/.test(token);

interface ParsedId {
  /** The words of the id, dates and revisions out, `4-5` already `4.5`. */
  words: string[];
  /** The date written in the id, as digits that sort (YYYYMMDD or shorter). */
  date: string | undefined;
  /** What follows `:` (`free`, `8b`). */
  tag: string | undefined;
  isFineTune: boolean;
}

function parseId(id: string): ParsedId {
  let rest = id.trim().replace(/\[([^\]]*)\]$/, ":$1");
  const isFineTune = rest.startsWith("ft:");
  if (isFineTune) rest = rest.split(":")[1] ?? rest;
  rest = rest.slice(rest.lastIndexOf("/") + 1).replace(/^~/, "");
  const colon = rest.indexOf(":");
  const tag = colon === -1 ? undefined : rest.slice(colon + 1);
  if (colon !== -1) rest = rest.slice(0, colon);
  let date: string | undefined;
  const keepDate = (year: string, month: string, day: string) => {
    date = `${year}${month}${day}`;
    return "";
  };
  rest = rest
    .toLowerCase()
    .replace(/[-_@](20\d\d)-?(\d\d)-?(\d\d)(?=$|[-_])/, (_, y, m, d) => keepDate(y, m, d))
    .replace(/[-_](\d\d)-(20\d\d)(?=$|[-_])/, (_, m, y) => keepDate(y, m, "00"))
    // `-25-12`: year and month in two words, at the end.
    .replace(/[-_](2[3-9])-(0[1-9]|1[0-2])$/, (_, y, m) => keepDate("", y, m))
    // `preview-05-20`: month and day after a release tag.
    .replace(/(preview|exp)[-_](\d\d)-(\d\d)(?=$|[-_])/, (_, word, m, d) => {
      keepDate("", m, d);
      return word;
    });
  const words: string[] = [];
  let joinable = false;
  for (const [index, token] of rest.split(/[-_ ]+/).entries()) {
    if (!token) continue;
    if (index > 0 && isShortDate(token)) {
      date ??= token;
      joinable = false;
      continue;
    }
    // `-001`: a revision of the same model.
    if (index > 0 && /^0\d\d$/.test(token)) {
      joinable = false;
      continue;
    }
    // `4-5` is version 4.5.
    if (/^\d{1,2}$/.test(token) && joinable) words[words.length - 1] += `.${token}`;
    else words.push(token);
    joinable = /^\d{1,2}(\.\d{1,2})*$/.test(words.at(-1) as string);
  }
  return { words, date, tag, isFineTune };
}

function written(words: readonly string[]): string {
  let result = "";
  let previous = "";
  for (const word of words) {
    let shown: string;
    const glued = GLUED.exec(word);
    if (SIZE.test(word)) shown = word.slice(0, -1) + word.slice(-1).toUpperCase();
    else if (LETTER_VERSION.test(word) || /^r\d+$/.test(word)) shown = word.toUpperCase();
    // `o3` and `4o` are written in lower case by their maker.
    else if (/^o\d+$/.test(word) || /^\d+o$/.test(word)) shown = word;
    else if (glued) shown = `${titled(glued[1] as string)} ${glued[2]}`;
    else shown = titled(word);
    // `GPT-5.2`, `GLM-4.6`, `GPT-OSS`, `DALL-E` keep their hyphen.
    const isJoined =
      (previous === "gpt" && (/^\d/.test(word) || word === "oss")) ||
      (previous === "glm" && /^\d/.test(word)) ||
      (previous === "dall" && word === "e");
    result += result === "" ? shown : `${isJoined ? "-" : " "}${shown}`;
    previous = word;
  }
  return result;
}

/**
 * A readable name made from an id, for a provider that gives none: no path, no date, versions with dots and the usual casing
 * (`claude-opus-4-8` is "Claude Opus 4.8", `gpt-5-mini-2025-08-07` is "GPT-5 Mini").
 */
export function prettyModelName(id: string): string {
  const { words, tag, isFineTune } = parseId(id);
  const isLatest = words.at(-1) === "latest" || tag === "latest";
  if (words.at(-1) === "latest") words.pop();
  let name = written(words) || id;
  if (tag && tag !== "latest") {
    const size = tag.split("-")[0] as string;
    name += SIZE.test(size) ? ` ${written(tag.split("-"))}` : ` (${tag})`;
  }
  if (isLatest) name += " (latest)";
  if (isFineTune) name += " (fine-tuned)";
  return name;
}

/**
 * The family of an id: its words without versions, dates, sizes and release tags (`gemini-2.5-flash` is `gemini-flash`).
 * A Claude model is known by its line alone (`opus`), as Anthropic's own API says it.
 */
export function modelFamily(id: string): string | undefined {
  const words = parseId(id)
    .words.filter(
      (word) =>
        !VERSION.test(word) &&
        !SIZE.test(word) &&
        !LETTER_VERSION.test(word) &&
        // `16e`: a count of experts, not a line.
        !/^\d+e$/.test(word) &&
        !RELEASE_TAGS.has(word),
    )
    .map((word) => GLUED.exec(word)?.[1] ?? word);
  if (words[0] === "claude" && words.length > 1) words.shift();
  return words.join("-") || undefined;
}

/** The date written in an id, as it sorts (`20250807`, `2411`). */
export const modelDate = (id: string): string | undefined => parseId(id).date;

/** The version in an id as numbers (`claude-opus-4-8` is `[4, 8]`); empty when it has none. */
export function modelVersion(id: string): number[] {
  for (const word of parseId(id).words) {
    const found =
      (VERSION.test(word) ? word : undefined) ??
      (LETTER_VERSION.test(word) ? word.slice(1) : undefined) ??
      GLUED.exec(word)?.[2] ??
      /^o(\d+)$/.exec(word)?.[1] ??
      /^(\d+)o$/.exec(word)?.[1];
    // A number this large is a context size, not a version.
    if (found && Number.parseInt(found, 10) < 1000) return found.split(".").map(Number);
  }
  return [];
}

type Ranked = Pick<CatalogModel, "id" | "releasedAt">;

const compareVersions = (left: number[], right: number[]): number => {
  for (let index = 0; index < Math.max(left.length, right.length); index++) {
    const difference = (left[index] ?? -1) - (right[index] ?? -1);
    if (difference !== 0) return difference;
  }
  return 0;
};

const compareText = (left: string, right: string): number =>
  left < right ? -1 : left > right ? 1 : 0;

/** The release day, when the provider says it. */
const dayOf = (model: Ranked | undefined): string => model?.releasedAt?.slice(0, 10) ?? "";

/** By release day when both have one, else nothing to say. */
const compareReleases = (left: Ranked | undefined, right: Ranked): number =>
  dayOf(left) && dayOf(right) ? compareText(dayOf(left), dayOf(right)) : 0;

/**
 * Oldest first. By release day when every one has it (a provider may number 4.20 before 4.3), else by version; then by the date
 * in the id, the dated id last, since it is the fixed one.
 */
function byAge<Model extends Ranked>(models: readonly Model[]): Model[] {
  const isDated = models.every((model) => model.releasedAt);
  return models.toSorted(
    (left, right) =>
      (isDated ? compareReleases(left, right) : 0) ||
      compareVersions(modelVersion(left.id), modelVersion(right.id)) ||
      compareText(dayOf(left), dayOf(right)) ||
      compareText(parseId(left.id).date ?? "", parseId(right.id).date ?? "") ||
      left.id.length - right.id.length ||
      compareText(right.id, left.id),
  );
}

/** What to pick when you want a family and not a model: "the newest Opus". */
export interface ModelSelector {
  family: string;
  /** Only this maker's, on an aggregator where two have a family of the same name. */
  maker?: string | undefined;
  /** Also preview and experimental models. Default false. */
  includePreview?: boolean | undefined;
}

const isPreview = (id: string): boolean =>
  parseId(id).words.some(
    (word) => word !== "latest" && word !== "stable" && RELEASE_TAGS.has(word),
  );

/** Chat models of the family that are neither being retired, nor moving aliases, nor variants (`:free`). */
function candidates(models: readonly CatalogModel[], selector: ModelSelector): CatalogModel[] {
  const found = models.filter(
    (model) =>
      model.kind === "chat" &&
      model.family === selector.family &&
      (selector.maker === undefined || model.maker === selector.maker) &&
      !model.isDeprecated &&
      (selector.includePreview || !isPreview(model.id)),
  );
  const fixed = found.filter(
    (model) => !model.isAlias && (model.driver === "ollama" || !model.id.includes(":")),
  );
  return fixed.length > 0 ? fixed : found;
}

/** The newest chat model of a family, or undefined. */
export function newestModel(
  models: readonly CatalogModel[],
  selector: ModelSelector,
): CatalogModel | undefined {
  return byAge(candidates(models, selector)).at(-1);
}

/**
 * A newer model of the same family and maker as `id`, to OFFER to the person: nothing here changes what is in use. The id may
 * already be gone from the list. Undefined when there is none.
 */
export function newerModel(
  models: readonly CatalogModel[],
  id: string,
  options: { includePreview?: boolean } = {},
): CatalogModel | undefined {
  const current = models.find((model) => model.id === id || model.aliases?.includes(id));
  const family = current?.family ?? modelFamily(id);
  if (family === undefined) return undefined;
  const newest = newestModel(models, { family, maker: current?.maker, ...options });
  if (!newest || newest.id === id || newest.aliases?.includes(id)) return undefined;
  const before = parseId(id).date;
  const after = parseId(newest.id).date;
  // `gpt-5` and `gpt-5-2025-08-07` are one model under two names.
  if (
    (before === undefined) !== (after === undefined) &&
    prettyModelName(id) === prettyModelName(newest.id)
  )
    return undefined;
  const order =
    compareReleases(newest, current ?? { id }) ||
    compareVersions(modelVersion(newest.id), modelVersion(id)) ||
    compareText(after ?? "", before ?? "");
  return order > 0 ? newest : undefined;
}

export interface ModelFamily {
  family: string;
  maker?: string | undefined;
  /** What `newestModel` picks for it; absent when the family only has models that are not offered as the newest. */
  newest: CatalogModel | undefined;
  /** Newest first. */
  models: CatalogModel[];
}

/** The chat models grouped by maker and family, for a "choose a family" picker. */
export function modelFamilies(models: readonly CatalogModel[]): ModelFamily[] {
  const groups = new Map<string, CatalogModel[]>();
  for (const model of models) {
    if (model.kind !== "chat" || model.family === undefined) continue;
    const key = `${model.maker ?? ""}\n${model.family}`;
    const group = groups.get(key);
    if (group) group.push(model);
    else groups.set(key, [model]);
  }
  return [...groups.entries()]
    .toSorted(([left], [right]) => compareText(left, right))
    .map(([, group]) => {
      const [first] = group as [CatalogModel];
      const family = first.family as string;
      return {
        family,
        maker: first.maker,
        newest: newestModel(group, { family, maker: first.maker }),
        models: byAge(group).toReversed(),
      };
    });
}

export interface ModelOption {
  /** The exact id: what you store. */
  value: string;
  /** The name to show. */
  label: string;
  /** The heading it goes under; empty when unknown. */
  group: string;
  /** Extra words a combobox search should match. */
  keywords: string[];
  model: CatalogModel;
}

/** A list as the options of a select or combobox: grouped by maker (or family, or provider), newest first in each group. */
export function modelOptions(
  models: readonly CatalogModel[],
  options: { groupBy?: "maker" | "family" | "provider" } = {},
): ModelOption[] {
  const groupBy = options.groupBy ?? "maker";
  const groupOf = (model: CatalogModel): string => {
    if (groupBy === "provider") return model.provider;
    if (groupBy === "family") return model.family ? written(model.family.split("-")) : "";
    return model.makerName ?? "";
  };
  return (
    byAge(models)
      .toReversed()
      .map((model) => ({
        value: model.id,
        label: model.name,
        group: groupOf(model),
        keywords: [model.id, model.maker, model.family, ...(model.aliases ?? [])].filter(
          (word): word is string => Boolean(word),
        ),
        model,
      }))
      // A stable sort keeps the newest first inside each group. Unknown groups go last.
      .toSorted(
        (left, right) =>
          Number(left.group === "") - Number(right.group === "") ||
          compareText(left.group, right.group),
      )
  );
}

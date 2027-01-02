// One declaration per provider, and from it: the live list of its models, kept and renewed; a provider to talk to them; and
// their prices. The list always comes from the provider's API. Nothing here ever changes the model a project has chosen.

import { createAnthropicProvider, type AnthropicOptions } from "./anthropic.ts";
import { DRIVERS, listFrom, type ListedModel, type ProviderDriver } from "./catalog-drivers.ts";
import {
  createClaudeSubscriptionProvider,
  type ClaudeSubscriptionOptions,
} from "./claude-subscription.ts";
import { coveredProvider, type AuthMethod } from "./connections.ts";
import { createGatewayProvider, createUnconfiguredProvider } from "./gateway.ts";
import type { GatewayOptions } from "./gateway.ts";
import { makerName, modelDate, newerModel, newestModel, prettyModelName } from "./models.ts";
import type { CatalogModel, CatalogPrice, ModelKind, ModelSelector } from "./models.ts";
import { knownPrice } from "./prices.ts";
import { pricingFrom, UnknownPriceError, type ModelPrice, type Pricing } from "./pricing.ts";
import { readGatewayStream } from "./streaming.ts";
import { AiProviderError, type AiErrorCode, type AiProvider } from "./types.ts";

export {
  DRIVERS,
  type DriverSpec,
  type ListedModel,
  type ProviderDriver,
} from "./catalog-drivers.ts";
export * from "./models.ts";

/** One provider, plugged: which one it is, its key and, when it is not the usual one, its address. */
export interface ProviderDeclaration {
  driver: ProviderDriver;
  /**
   * For a driver that sells both (`opencode`): `subscription` lists and calls the plan's address, and is covered like the other
   * subscriptions of the kit. A plan may go on into a paid balance (OpenCode's "Use balance", on from the start for teams):
   * with it on, declare `isCovered: false`, or those calls cost money with zero in the ledger and no ceiling. Default `api`.
   */
  auth?: AuthMethod | undefined;
  /** The API key; for `claude-subscription`, the token of `claude setup-token`. */
  apiKey?: string | undefined;
  /** The base address, up to the version (`https://host/v1`). Required for `openai-compatible`. */
  url?: string | undefined;
  /** Your prices for this provider's models, by exact id. */
  prices?: Record<string, ModelPrice> | undefined;
  /**
   * Nothing is paid per call (a local server, a plan): calls cost zero in the ledger and a missing price refuses nothing.
   * Default true for `claude-subscription` and for `auth: "subscription"`, false for the others. Declare false for a plan
   * that goes on into a paid balance.
   */
  isCovered?: boolean | undefined;
  /**
   * Further headers, on the list and on the calls of the OpenAI dialect. A public list at the driver's own address (`opencode`)
   * gets neither them nor the key.
   */
  headers?: Record<string, string> | undefined;
}

/** What is kept of a list. */
export interface StoredModelList {
  models: ListedModel[];
  /** Epoch milliseconds. */
  fetchedAt: number;
}

/** Where the last good list of each provider is kept between processes (`createPostgresModelListStore` for one). */
export interface ModelListStore {
  load(key: string): Promise<StoredModelList | null>;
  save(key: string, list: StoredModelList): Promise<void>;
  delete(key: string): Promise<void>;
}

/** The store of tests and of a single process. */
export function createMemoryModelListStore(): ModelListStore {
  const lists = new Map<string, string>();
  return {
    async load(key) {
      const found = lists.get(key);
      return found ? (JSON.parse(found) as StoredModelList) : null;
    },
    async save(key, list) {
      lists.set(key, JSON.stringify(list));
    },
    async delete(key) {
      lists.delete(key);
    },
  };
}

/** A question the catalog cannot answer: a name that is not declared, a driver with no list, a family with no model. */
export class ModelCatalogError extends AiProviderError {
  constructor(
    readonly reason: "unknown_provider" | "listing_unsupported" | "no_match",
    message: string,
  ) {
    super(reason === "no_match" ? "model_unknown" : "not_configured", message);
    this.name = "ModelCatalogError";
  }
}

export interface ModelCatalogOptions<Name extends string> {
  providers: Record<Name, ProviderDeclaration>;
  /** Your prices for any provider's models, by exact id. */
  prices?: Record<string, ModelPrice>;
  /** Default in memory. */
  store?: ModelListStore;
  /** How long a list is used before it is read again. Default 6 hours. */
  ttlMs?: number;
  /** After a failed read, how long before the next try. Default 1 minute. */
  retryMs?: number;
  /** Most a whole listing may take. Default 15 s. */
  timeoutMs?: number;
  /** Most bytes a whole listing may answer. Default 16 MB. */
  maxBytes?: number;
  fetch?: typeof fetch;
  now?: () => number;
  /** Told about a list or a store that failed. Names and errors only, never a key. */
  onError?: ((error: unknown, provider: string) => void) | undefined;
}

export interface ModelList {
  provider: string;
  models: CatalogModel[];
  /** When the provider gave it (epoch milliseconds). */
  fetchedAt: number;
  /** The provider could not be read now: this is the last list it gave. */
  isStale: boolean;
  /** Why it could not be renewed. */
  error?: AiErrorCode;
}

export interface ListOptions {
  /** Reads the provider now, whatever the age of the list. */
  refresh?: boolean;
  /** Default `chat`: what converses. `all` brings embeddings, audio, images and the rest. */
  kind?: ModelKind | "all";
}

export interface ProviderOptions {
  /** The exact id to call. There is no default: which model runs is your choice. */
  model: string;
  /** One call, streaming included. */
  timeoutMs?: number;
  /** Claude only: how much the model may reason. */
  effort?: AnthropicOptions["effort"];
  /** More options of the OpenAI dialect, over what the driver sets. */
  gateway?: Partial<Omit<GatewayOptions, "apiKey" | "defaultModel">>;
  /** More options of the `claude` program. */
  claude?: Partial<Omit<ClaudeSubscriptionOptions, "token" | "defaultModel">>;
}

export interface DeclaredProvider<Name extends string = string> {
  name: Name;
  driver: ProviderDriver;
  /** False for the `claude` program, which has no list: only aliases such as `opus`. */
  canList: boolean;
  /** False while a driver that needs a key has none. */
  isConfigured: boolean;
}

export interface ModelCatalog<Name extends string = string> {
  /** What was declared, for a screen. Never a key. */
  providers(): DeclaredProvider<Name>[];
  /** The provider's models, from memory while fresh. Throws only when there is no list to give at all. */
  list(name: Name, options?: ListOptions): Promise<ModelList>;
  /** Every provider that has a list; one that fails is in `errors` and does not hide the others. */
  listAll(options?: ListOptions): Promise<{
    models: CatalogModel[];
    lists: ModelList[];
    errors: { provider: Name; error: unknown }[];
  }>;
  /**
   * The newest model of a family, against the live list: a new one shows up by itself. Store the `id` it returns and use that
   * until the person chooses to move.
   */
  resolve(name: Name, selector: ModelSelector): Promise<CatalogModel>;
  /** A newer model of the same family as the one in use, to offer. Nothing changes by itself. */
  newerThan(name: Name, id: string): Promise<CatalogModel | undefined>;
  /** A provider of the kit for one model, with this catalog's prices. */
  provider(name: Name, options: ProviderOptions): AiProvider;
  /** The prices of a provider's models: yours, then its API's, then the kit's table. */
  pricing(name: Name): Pricing;
  /** Drops the kept list, after a key or an account changed. */
  forget(name: Name): Promise<void>;
}

// The drivers whose model API says prices.
const PRICED_BY_API = new Set<ProviderDriver>(["openrouter", "xai", "opencode"]);

/** Whether anyone can read the list of this declaration: only at the driver's own addresses, never at one you gave. */
const isPublicList = ({ driver, url }: ProviderDeclaration): boolean => {
  const spec = DRIVERS[driver];
  return spec.hasPublicList === true && (url === spec.url || url === spec.subscriptionUrl);
};

const isCoveredBy = ({ driver, auth, isCovered }: ProviderDeclaration): boolean =>
  isCovered ?? (driver === "claude-subscription" || auth === "subscription");

interface Entry extends StoredModelList {
  /** By id and by alias. */
  byId: Map<string, ListedModel>;
}

interface Loaded {
  entry: Entry;
  isStale: boolean;
  error?: AiErrorCode;
}

/** The API's price on the day it is asked: it may have changed since the list was read. */
function priceOn(model: ListedModel | undefined, day: string): ModelPrice | undefined {
  const turn = model?.laterPrices?.findLast(({ from }) => from <= day);
  return turn ? turn.price : model?.price;
}

const entryOf = (list: StoredModelList): Entry => {
  const byId = new Map<string, ListedModel>();
  for (const model of list.models) for (const alias of model.aliases ?? []) byId.set(alias, model);
  for (const model of list.models) byId.set(model.id, model);
  return { ...list, byId };
};

/** Two models of one list never share a name in a picker: the dated one says its date. */
function distinct(models: CatalogModel[]): CatalogModel[] {
  const count = (list: CatalogModel[]) => {
    const names = new Map<string, number>();
    for (const { name } of list) names.set(name, (names.get(name) ?? 0) + 1);
    return names;
  };
  const dated = (date: string) =>
    date.length === 8 ? `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6)}` : date;
  let names = count(models);
  const withDates = models.map((model) => {
    const date = modelDate(model.id);
    return (names.get(model.name) ?? 0) > 1 && date
      ? { ...model, name: `${model.name} (${dated(date)})` }
      : model;
  });
  names = count(withDates);
  const seen = new Set<string>();
  return withDates.map((model) => {
    if ((names.get(model.name) ?? 0) < 2) return model;
    // The first keeps the name; the others say their id.
    if (!seen.has(model.name)) {
      seen.add(model.name);
      return model;
    }
    return { ...model, name: `${model.name} (${model.id})` };
  });
}

export function createModelCatalog<Name extends string>(
  options: ModelCatalogOptions<Name>,
): ModelCatalog<Name> {
  const store = options.store ?? createMemoryModelListStore();
  const ttlMs = options.ttlMs ?? 6 * 3_600_000;
  const retryMs = options.retryMs ?? 60_000;
  const now = options.now ?? Date.now;
  const send = options.fetch ?? fetch;
  const declared = new Map<string, ProviderDeclaration & { url: string | undefined }>();
  for (const [name, declaration] of Object.entries<ProviderDeclaration>(options.providers)) {
    const spec = Object.hasOwn(DRIVERS, declaration.driver)
      ? DRIVERS[declaration.driver]
      : undefined;
    if (!spec)
      throw new Error(
        `provider "${name}": unknown driver "${declaration.driver}"; use one of ${Object.keys(DRIVERS).join(", ")}`,
      );
    const isPlan = declaration.auth === "subscription";
    if (isPlan && !spec.subscriptionUrl)
      throw new Error(
        `provider "${name}": the driver "${declaration.driver}" has no subscription address; leave auth out`,
      );
    const address = declaration.url ?? (isPlan ? spec.subscriptionUrl : spec.url);
    const url = address?.replace(/\/+$/, "");
    if (declaration.driver !== "claude-subscription" && !url)
      throw new Error(`provider "${name}": give its url, up to the version (https://host/v1)`);
    if (url && !URL.canParse(url)) throw new Error(`provider "${name}": its url is not an address`);
    declared.set(name, { ...declaration, url });
  }

  const memory = new Map<string, Entry>();
  const failures = new Map<string, { at: number; error: unknown }>();
  const reading = new Map<string, Promise<Loaded>>();
  const generations = new Map<string, number>();

  const declarationOf = (name: string) => {
    const found = declared.get(name);
    if (!found) throw new ModelCatalogError("unknown_provider", `no provider is named "${name}"`);
    return found;
  };
  const isConfigured = (declaration: ProviderDeclaration): boolean =>
    !DRIVERS[declaration.driver].needsKey || Boolean(declaration.apiKey);
  const keyOf = (name: string) => {
    const { driver, url } = declarationOf(name);
    return `${name}|${driver}|${url ?? ""}`;
  };
  const report = (error: unknown, name: string) => {
    try {
      options.onError?.(error, name);
    } catch {
      // Whoever listens never breaks the read.
    }
  };
  const isFresh = (entry: Entry) => now() - entry.fetchedAt < ttlMs;

  async function renew(name: string, refresh: boolean): Promise<Loaded> {
    const declaration = declarationOf(name);
    const key = keyOf(name);
    const generation = generations.get(key) ?? 0;
    const isCurrent = () => (generations.get(key) ?? 0) === generation;
    // Another process may have read a newer one.
    const stored = await store.load(key).catch((error) => {
      report(error, name);
      return null;
    });
    let entry = memory.get(key);
    if (stored && isCurrent() && (!entry || stored.fetchedAt > entry.fetchedAt)) {
      entry = entryOf(stored);
      memory.set(key, entry);
    }
    if (!refresh && entry && isFresh(entry)) return { entry, isStale: false };
    const stale = (error: unknown): Loaded => {
      if (!entry) throw error;
      return {
        entry,
        isStale: true,
        error: error instanceof AiProviderError ? error.code : "unavailable",
      };
    };
    const failed = failures.get(key);
    if (!refresh && failed && now() - failed.at < retryMs) return stale(failed.error);
    try {
      const isPublic = isPublicList(declaration);
      if (!isPublic && !isConfigured(declaration))
        throw new AiProviderError("not_configured", `provider "${name}" has no key`);
      const models = await listFrom({
        driver: declaration.driver,
        url: declaration.url as string,
        // Nothing of yours goes to a list anyone can read.
        apiKey: isPublic ? undefined : declaration.apiKey,
        headers: isPublic ? undefined : declaration.headers,
        now: now(),
        fetch: send,
        timeoutMs: options.timeoutMs ?? 15_000,
        maxBytes: options.maxBytes ?? 16 * 1024 * 1024,
      });
      // An empty answer does not replace a list that had models.
      if (models.length === 0 && entry?.models.length)
        throw new AiProviderError("invalid_response", "model list: empty");
      const list = { models, fetchedAt: now() };
      const next = entryOf(list);
      if (isCurrent()) {
        memory.set(key, next);
        failures.delete(key);
        await store.save(key, list).catch((error) => report(error, name));
      }
      return { entry: next, isStale: false };
    } catch (error) {
      if (isCurrent()) failures.set(key, { at: now(), error });
      report(error, name);
      return stale(error);
    }
  }

  /** One read at a time for each provider, shared by whoever asks meanwhile. */
  function load(name: string, refresh: boolean): Promise<Loaded> {
    if (declarationOf(name).driver === "claude-subscription")
      return Promise.reject(
        new ModelCatalogError(
          "listing_unsupported",
          "the claude program has no model list: resolve a family (opus, sonnet), or list with an API key",
        ),
      );
    const key = keyOf(name);
    const entry = memory.get(key);
    if (!refresh && entry && isFresh(entry)) return Promise.resolve({ entry, isStale: false });
    const flight = `${refresh}|${key}`;
    // A read of now serves whoever only wanted a fresh enough one.
    const running = reading.get(`true|${key}`) ?? reading.get(flight);
    if (running) return running;
    const started: Promise<Loaded> = renew(name, refresh).finally(() => {
      // After `forget`, the place may already hold a newer read.
      if (reading.get(flight) === started) reading.delete(flight);
    });
    reading.set(flight, started);
    return started;
  }

  /** Yours, then what the API said, then the kit's table. */
  function priceOf(name: string, id: string): CatalogPrice | undefined {
    const declaration = declarationOf(name);
    for (const prices of [declaration.prices, options.prices])
      if (prices && Object.hasOwn(prices, id))
        return { ...(prices[id] as ModelPrice), source: "project" };
    const today = new Date(now()).toISOString().slice(0, 10);
    const listed = priceOn(memory.get(keyOf(name))?.byId.get(id), today);
    if (listed) return { ...listed, source: "api" };
    const table = declaration.driver === "claude-subscription" ? "anthropic" : declaration.driver;
    const known = knownPrice(id, table);
    return known ? { ...known, source: "kit" } : undefined;
  }

  function pricing(name: Name): Pricing {
    const { driver } = declarationOf(name);
    const isCovered = isCoveredBy(declarationOf(name));
    return pricingFrom(
      (model) => {
        const found = priceOf(name, model);
        // Nothing is paid per call: nothing is reserved either, whatever the model would cost elsewhere.
        if (isCovered)
          return { inputUsdMicrosPerMillionTokens: 0, outputUsdMicrosPerMillionTokens: 0 };
        if (!found) throw new UnknownPriceError(model);
        const { source: _source, ...price } = found;
        return price;
      },
      // Where the API is what says the price, the list is read before the first call.
      // A kept list answers at once; an old one is renewed, so the price follows the API's.
      PRICED_BY_API.has(driver) && !isCovered
        ? async (model) => {
            if (priceOf(name, model)?.source !== "project") await load(name, false).catch(() => {});
          }
        : undefined,
    );
  }

  const modelsOf = (name: string, entry: Entry): CatalogModel[] => {
    const { driver } = declarationOf(name);
    return distinct(
      entry.models.map(({ price: _price, laterPrices: _later, ...model }) => {
        const price = priceOf(name, model.id);
        return { ...model, provider: name, driver, ...(price ? { price } : {}) };
      }),
    );
  };

  async function list(name: Name, listOptions: ListOptions = {}): Promise<ModelList> {
    const { entry, isStale, error } = await load(name, listOptions.refresh ?? false);
    const kind = listOptions.kind ?? "chat";
    const models = modelsOf(name, entry);
    return {
      provider: name,
      models: kind === "all" ? models : models.filter((model) => model.kind === kind),
      fetchedAt: entry.fetchedAt,
      isStale,
      ...(error ? { error } : {}),
    };
  }

  /** The `claude` program takes an alias and picks the newest model of it itself. */
  function alias(name: Name, family: string): CatalogModel {
    const price = priceOf(name, family);
    return {
      id: family,
      provider: name,
      driver: "claude-subscription",
      kind: "chat",
      name: `Claude ${prettyModelName(family)}`,
      maker: "anthropic",
      makerName: makerName("anthropic"),
      family,
      isAlias: true,
      ...(price ? { price } : {}),
    };
  }

  return {
    providers: () =>
      [...declared].map(([name, declaration]) => ({
        name: name as Name,
        driver: declaration.driver,
        canList: declaration.driver !== "claude-subscription",
        isConfigured: isConfigured(declaration),
      })),
    list,
    async listAll(listOptions) {
      const names = [...declared]
        .filter(
          ([, declaration]) =>
            declaration.driver !== "claude-subscription" &&
            (isPublicList(declaration) || isConfigured(declaration)),
        )
        .map(([name]) => name as Name);
      const lists: ModelList[] = [];
      const errors: { provider: Name; error: unknown }[] = [];
      const results = await Promise.allSettled(names.map((name) => list(name, listOptions)));
      results.forEach((result, index) => {
        if (result.status === "fulfilled") lists.push(result.value);
        else errors.push({ provider: names[index] as Name, error: result.reason });
      });
      return { models: lists.flatMap((found) => found.models), lists, errors };
    },
    async resolve(name, selector) {
      if (declarationOf(name).driver === "claude-subscription") {
        if (/^[a-z]+$/.test(selector.family)) return alias(name, selector.family);
      } else {
        const found = newestModel((await list(name)).models, selector);
        if (found) return found;
      }
      throw new ModelCatalogError(
        "no_match",
        `provider "${name}" has no model of the family "${selector.family}"`,
      );
    },
    async newerThan(name, id) {
      // The program has no list, and its aliases move by themselves: there is nothing to offer.
      if (declarationOf(name).driver === "claude-subscription") return undefined;
      return newerModel((await list(name)).models, id);
    },
    provider(name, providerOptions) {
      const declaration = declarationOf(name);
      const { driver, apiKey, url, headers } = declaration;
      const { model, timeoutMs } = providerOptions;
      const spec = DRIVERS[driver];
      const isCovered = isCoveredBy(declaration);
      let provider: AiProvider;
      if (!isConfigured(declaration)) provider = createUnconfiguredProvider(model);
      else if (driver === "claude-subscription")
        provider = createClaudeSubscriptionProvider({
          token: apiKey as string,
          defaultModel: model,
          timeoutMs,
          ...providerOptions.claude,
        });
      else if (driver === "anthropic")
        provider = createAnthropicProvider({
          apiKey: apiKey as string,
          defaultModel: model,
          url: `${url}/messages`,
          fetch: send,
          ...(timeoutMs === undefined ? {} : { timeoutMs }),
          ...(providerOptions.effort ? { effort: providerOptions.effort } : {}),
        });
      else
        provider = createGatewayProvider({
          apiKey: apiKey || "none",
          url: `${url}${driver === "gemini" ? "/openai" : ""}/chat/completions`,
          defaultModel: model,
          fetch: send,
          readStream: readGatewayStream,
          reasoning: !spec.chat?.disablesReasoning,
          ...(spec.chat?.format ? { format: spec.chat.format } : {}),
          ...(spec.chat?.maxTokensField ? { maxTokensField: spec.chat.maxTokensField } : {}),
          ...(spec.chat?.omitTemperature ? { omitTemperature: true } : {}),
          ...(headers ? { headers: () => headers } : {}),
          ...(timeoutMs === undefined ? {} : { timeoutMs }),
          ...providerOptions.gateway,
        });
      return {
        ...(isCovered ? coveredProvider(provider) : provider),
        pricing: pricing(name),
      };
    },
    pricing,
    async forget(name) {
      const key = keyOf(name);
      generations.set(key, (generations.get(key) ?? 0) + 1);
      memory.delete(key);
      failures.delete(key);
      reading.delete(`true|${key}`);
      reading.delete(`false|${key}`);
      await store.delete(key);
    },
  };
}

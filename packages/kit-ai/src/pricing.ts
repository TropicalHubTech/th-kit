// Cost accounting. Money is millionths of a US dollar (integers); prices are per million tokens.

import { knownPrice } from "./prices.ts";
import { AiProviderError, type AiProvider } from "./types.ts";

export interface ModelPrice {
  inputUsdMicrosPerMillionTokens: number;
  outputUsdMicrosPerMillionTokens: number;
  /** For prompt tokens read from the cache. Absent: charged as input. */
  cacheReadUsdMicrosPerMillionTokens?: number;
  /** For prompt tokens written to the cache (the 5-minute one). Absent: 1.25 times the input. */
  cacheWriteUsdMicrosPerMillionTokens?: number;
  /** What the whole call costs once its prompt is longer than `overInputTokens`, for a model priced by prompt length. */
  longContext?: {
    overInputTokens: number;
    inputUsdMicrosPerMillionTokens: number;
    outputUsdMicrosPerMillionTokens: number;
    cacheReadUsdMicrosPerMillionTokens?: number;
    cacheWriteUsdMicrosPerMillionTokens?: number;
  };
}

/** The parts of a prompt that a provider prices apart. Both are counted inside the input tokens, never added to them. */
export interface CachedTokens {
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
}

export interface Pricing {
  /** Throws `UnknownPriceError` for a model no source gives a price for. */
  priceOf(model: string): ModelPrice;
  /**
   * What a call cost, rounded up to a whole micro-dollar. `inputTokens` is the whole prompt; give `cached` (a
   * `CompletionResult` will do) and its cached parts are charged at their own rates.
   */
  costMicros(
    model: string,
    inputTokens: number,
    outputTokens: number,
    cached?: CachedTokens,
  ): number;
  /**
   * The most a call can cost: the whole prompt in, at the cache write rate when that is dearer, and the whole output
   * allowance out. Reserved before the call.
   */
  estimateCostMicros(model: string, promptCharacters: number, maxOutputTokens: number): number;
  /** Gets what is needed to price a model (a catalog reads the provider's list). Awaited before a call is reserved. */
  load?(model: string): Promise<void>;
}

/** A metered call was not made: nobody gave a price for its model, so no ceiling could hold it. Nothing was sent. */
export class UnknownPriceError extends AiProviderError {
  constructor(readonly model: string) {
    super(
      "price_unknown",
      `no price is known for model "${model}": give it in createPricing({ prices }) or in the catalog's prices`,
    );
    this.name = "UnknownPriceError";
  }
}

/** A conservative price (US$ 1 in, US$ 4 out per million tokens), for who chooses to charge unknown models instead of refusing them. */
export const FALLBACK_PRICE: ModelPrice = {
  inputUsdMicrosPerMillionTokens: 1_000_000,
  outputUsdMicrosPerMillionTokens: 4_000_000,
};
const FREE: ModelPrice = { inputUsdMicrosPerMillionTokens: 0, outputUsdMicrosPerMillionTokens: 0 };

/** About three characters per token over-counts a little for most text, which is the safe side for a ceiling. */
export const CHARACTERS_PER_TOKEN = 3;
export const estimateTokens = (characters: number): number =>
  Math.ceil(characters / CHARACTERS_PER_TOKEN);

// A write nobody gave a rate for is never charged as plain input, which is less than it costs: the API bills 1.25 times.
const CACHE_WRITE_FACTOR = 1.25;

export interface PricingOptions {
  /** Your prices, by the exact id. They win over every other source. */
  prices?: Record<string, ModelPrice>;
  /** Charges a model without a price this much. Absent: such a model is refused (`UnknownPriceError`). */
  fallback?: ModelPrice;
}

/** A `Pricing` from the one function that says what each model costs. */
export function pricingFrom(
  priceOf: (model: string) => ModelPrice,
  load?: (model: string) => Promise<void>,
): Pricing {
  const tierOf = (model: string, inputTokens: number) => {
    const price = priceOf(model);
    return price.longContext && inputTokens > price.longContext.overInputTokens
      ? price.longContext
      : price;
  };
  const costMicros = (
    model: string,
    inputTokens: number,
    outputTokens: number,
    { cacheReadTokens = 0, cacheWriteTokens = 0 }: CachedTokens = {},
  ): number => {
    const tier = tierOf(model, inputTokens);
    const input = tier.inputUsdMicrosPerMillionTokens;
    return Math.ceil(
      ((inputTokens - cacheReadTokens - cacheWriteTokens) * input +
        cacheReadTokens * (tier.cacheReadUsdMicrosPerMillionTokens ?? input) +
        cacheWriteTokens *
          (tier.cacheWriteUsdMicrosPerMillionTokens ?? input * CACHE_WRITE_FACTOR) +
        outputTokens * tier.outputUsdMicrosPerMillionTokens) /
        1_000_000,
    );
  };
  return {
    priceOf,
    costMicros,
    estimateCostMicros: (model, promptCharacters, maxOutputTokens) => {
      const tokens = estimateTokens(promptCharacters);
      const tier = tierOf(model, tokens);
      // The whole prompt may be written to the cache.
      const isWriteDearer =
        (tier.cacheWriteUsdMicrosPerMillionTokens ?? 0) > tier.inputUsdMicrosPerMillionTokens;
      return costMicros(model, tokens, maxOutputTokens, {
        cacheWriteTokens: isWriteDearer ? tokens : 0,
      });
    },
    ...(load ? { load } : {}),
  };
}

/** Your prices, then the kit's table of known ones (`prices.ts`). Models named `fake/...` are free. */
export function createPricing(options: PricingOptions = {}): Pricing {
  const prices = options.prices ?? {};
  return pricingFrom((model) => {
    if (model.startsWith("fake/")) return FREE;
    const price =
      (Object.hasOwn(prices, model) ? prices[model] : undefined) ??
      knownPrice(model) ??
      options.fallback;
    if (!price) throw new UnknownPriceError(model);
    return price;
  });
}

export const defaultPricing: Pricing = createPricing();

/** For calls nobody pays one by one: a model without a price counts as zero instead of being refused. */
function withoutRefusal(pricing: Pricing): Pricing {
  const zeroWhenUnknown = <Value>(read: () => Value, zero: Value): Value => {
    try {
      return read();
    } catch (error) {
      if (error instanceof UnknownPriceError) return zero;
      throw error;
    }
  };
  return {
    priceOf: (model) => zeroWhenUnknown(() => pricing.priceOf(model), FREE),
    costMicros: (model, input, output, cached) =>
      zeroWhenUnknown(() => pricing.costMicros(model, input, output, cached), 0),
    estimateCostMicros: (model, characters, output) =>
      zeroWhenUnknown(() => pricing.estimateCostMicros(model, characters, output), 0),
    ...(pricing.load ? { load: (model: string) => pricing.load!(model) } : {}),
  };
}

/** The pricing of a call: the one given, else the provider's own, else the default; a covered provider is never refused. */
export function pricingFor(
  provider: Pick<AiProvider, "pricing" | "isCovered">,
  given?: Pricing,
): Pricing {
  const pricing = given ?? provider.pricing ?? defaultPricing;
  return provider.isCovered ? withoutRefusal(pricing) : pricing;
}

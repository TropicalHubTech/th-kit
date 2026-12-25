// Cost accounting. Money is millionths of a US dollar (integers); prices are per million tokens.

export interface ModelPrice {
  inputUsdMicrosPerMillionTokens: number;
  outputUsdMicrosPerMillionTokens: number;
}

export interface Pricing {
  priceOf(model: string): ModelPrice;
  /** What a call cost, rounded up to a whole micro-dollar. */
  costMicros(model: string, inputTokens: number, outputTokens: number): number;
  /** The most a call can cost: the whole prompt in, the whole output allowance out. Reserved before the call. */
  estimateCostMicros(model: string, promptCharacters: number, maxOutputTokens: number): number;
}

/** A model the table does not know is charged at this conservative price (US$ 1 in, US$ 4 out per million tokens). */
export const FALLBACK_PRICE: ModelPrice = {
  inputUsdMicrosPerMillionTokens: 1_000_000,
  outputUsdMicrosPerMillionTokens: 4_000_000,
};
const FREE: ModelPrice = { inputUsdMicrosPerMillionTokens: 0, outputUsdMicrosPerMillionTokens: 0 };

/** About three characters per token over-counts a little for most text, which is the safe side for a ceiling. */
export const CHARACTERS_PER_TOKEN = 3;
export const estimateTokens = (characters: number): number =>
  Math.ceil(characters / CHARACTERS_PER_TOKEN);

export interface PricingOptions {
  prices?: Record<string, ModelPrice>;
  fallback?: ModelPrice;
}

/** Models named `fake/...` are free; unknown ones cost the fallback, so ceilings trip early instead of late. */
export function createPricing(options: PricingOptions = {}): Pricing {
  const prices = options.prices ?? {};
  const fallback = options.fallback ?? FALLBACK_PRICE;
  const priceOf = (model: string): ModelPrice =>
    model.startsWith("fake/")
      ? FREE
      : ((Object.hasOwn(prices, model) ? prices[model] : undefined) ?? fallback);
  const costMicros = (model: string, inputTokens: number, outputTokens: number): number => {
    const price = priceOf(model);
    return Math.ceil(
      (inputTokens * price.inputUsdMicrosPerMillionTokens +
        outputTokens * price.outputUsdMicrosPerMillionTokens) /
        1_000_000,
    );
  };
  return {
    priceOf,
    costMicros,
    estimateCostMicros: (model, promptCharacters, maxOutputTokens) =>
      costMicros(model, estimateTokens(promptCharacters), maxOutputTokens),
  };
}

export const defaultPricing: Pricing = createPricing();

// Prices the provider's model API does not tell, kept as data. This is the only file to edit when a model or a price changes:
// add the EXACT id the API takes, read the price on the page in `source`, and move `checkedOn` to the day you read it. Never
// write a price from memory. A price given by the project or by the provider's API wins over this table, and a model that is
// not here and has no other price is refused by a metered call (`UnknownPriceError`) instead of being guessed.
//
// Standard, synchronous, pay-per-use prices in US dollars per million tokens: no batch, priority or regional discounts or
// surcharges. Where a provider charges by the time of day, the higher price is here. Cache rates are given only for a provider
// whose cached tokens the kit counts (Anthropic).

import type { ModelPrice } from "./pricing.ts";

export interface KnownPriceTable {
  /** The official page the prices were read on. */
  source: string;
  /** The day they were read (YYYY-MM-DD). */
  checkedOn: string;
  /** By the exact id the API takes. */
  prices: Readonly<Record<string, ModelPrice>>;
}

const usd = (input: number, output: number): ModelPrice => ({
  inputUsdMicrosPerMillionTokens: Math.round(input * 1_000_000),
  outputUsdMicrosPerMillionTokens: Math.round(output * 1_000_000),
});

/** A Claude model: `cacheWrite` is the 5-minute write, the only one the kit asks for. */
const claude = (input: number, output: number, cacheWrite: number, cacheRead: number) => ({
  ...usd(input, output),
  cacheReadUsdMicrosPerMillionTokens: Math.round(cacheRead * 1_000_000),
  cacheWriteUsdMicrosPerMillionTokens: Math.round(cacheWrite * 1_000_000),
});

/** A price with a dearer tier for a prompt of more than `overInputTokens`. */
const tiered = (
  input: number,
  output: number,
  overInputTokens: number,
  longInput: number,
  longOutput: number,
): ModelPrice => ({
  ...usd(input, output),
  longContext: { overInputTokens, ...usd(longInput, longOutput) },
});

const OPENAI_LONG = 272_000;

export const KNOWN_PRICES: Readonly<
  Record<"anthropic" | "openai" | "gemini" | "mistral" | "deepseek" | "groq", KnownPriceTable>
> = {
  anthropic: {
    source: "https://platform.claude.com/docs/en/about-claude/pricing",
    checkedOn: "2027-01-02",
    prices: {
      "claude-fable-5-2": claude(8, 40, 10, 0.2),
      "claude-fable-5-1": claude(10, 50, 12.5, 0.25),
      "claude-fable-5": claude(10, 50, 12.5, 1),
      "claude-opus-5-6": claude(4, 20, 5, 0.2),
      "claude-opus-5-5": claude(4, 20, 5, 0.2),
      "claude-opus-5": claude(5, 25, 6.25, 0.5),
      "claude-opus-4-8": claude(5, 25, 6.25, 0.5),
      "claude-opus-4-7": claude(5, 25, 6.25, 0.5),
      "claude-opus-4-6": claude(5, 25, 6.25, 0.5),
      "claude-opus-4-5": claude(5, 25, 6.25, 0.5),
      "claude-opus-4-5-20251101": claude(5, 25, 6.25, 0.5),
      "claude-sonnet-5-6": claude(2, 10, 2.5, 0.1),
      "claude-sonnet-5-5": claude(2, 10, 2.5, 0.1),
      "claude-sonnet-5": claude(2, 10, 2.5, 0.2),
      "claude-sonnet-4-6": claude(3, 15, 3.75, 0.3),
      "claude-haiku-5-5": {
        ...claude(0.1, 0.5, 0.125, 0.01),
        longContext: { overInputTokens: 100_000, ...claude(0.5, 2.5, 0.625, 0.05) },
      },
      "claude-haiku-4-5": claude(1, 5, 1.25, 0.1),
      "claude-haiku-4-5-20251001": claude(1, 5, 1.25, 0.1),
    },
  },
  openai: {
    source: "https://developers.openai.com/api/docs/pricing",
    checkedOn: "2027-01-01",
    prices: {
      "gpt-6.3-astra": tiered(8, 40, OPENAI_LONG, 16, 60),
      "gpt-6.2-astra": tiered(8, 40, OPENAI_LONG, 16, 60),
      "gpt-6.2-sol": tiered(2, 10, OPENAI_LONG, 4, 15),
      "gpt-6.1-sol": tiered(2, 10, OPENAI_LONG, 4, 15),
      "gpt-6.1-terra": tiered(1, 5, OPENAI_LONG, 2, 7.5),
      "gpt-6-astra": tiered(10, 50, OPENAI_LONG, 20, 75),
      "gpt-6-sol": tiered(2, 10, OPENAI_LONG, 4, 15),
      "gpt-6-luna": tiered(0.1, 0.5, OPENAI_LONG, 0.2, 0.75),
      "gpt-5.6-sol": tiered(5, 30, OPENAI_LONG, 10, 45),
      "gpt-5.6-terra": tiered(2, 12, OPENAI_LONG, 4, 18),
      "gpt-5.6-luna": tiered(0.2, 1.2, OPENAI_LONG, 0.4, 1.8),
      "gpt-5.5": tiered(5, 30, OPENAI_LONG, 10, 45),
      "gpt-5.5-pro": tiered(30, 180, OPENAI_LONG, 60, 270),
      "gpt-5.4": tiered(2.5, 15, OPENAI_LONG, 5, 22.5),
      "gpt-5.4-pro": tiered(30, 180, OPENAI_LONG, 60, 270),
      "gpt-5.4-mini": usd(0.75, 4.5),
      "gpt-5.4-nano": usd(0.2, 1.25),
      "gpt-5.2": usd(1.75, 14),
      "gpt-5.2-pro": usd(21, 168),
      "gpt-5.1": usd(1.25, 10),
      "gpt-4.1": usd(2, 8),
      "gpt-4.1-mini": usd(0.4, 1.6),
      "gpt-4o": usd(2.5, 10),
      "gpt-4o-mini": usd(0.15, 0.6),
    },
  },
  gemini: {
    source: "https://ai.google.dev/gemini-api/docs/pricing",
    checkedOn: "2027-01-01",
    prices: {
      "gemini-4-carbon": usd(4, 20),
      "gemini-4-neon": usd(3, 15),
      "gemini-4-hydrogen": usd(1.5, 7.5),
      "gemini-helium": usd(1.5, 7.5),
      "gemini-3.8-flash": usd(1.5, 7.5),
      "gemini-3.6-flash": usd(1.5, 7.5),
      "gemini-3.5-flash-lite": usd(0.3, 2.5),
      "gemini-3.1-pro-preview": tiered(2, 12, 200_000, 4, 18),
      "gemini-3.1-pro-preview-customtools": tiered(2, 12, 200_000, 4, 18),
      // Audio input costs more; the kit sends text.
      "gemini-3.1-flash-lite": usd(0.25, 1.5),
      "gemini-3-flash-preview": usd(0.5, 3),
      "gemini-2.5-flash-lite": usd(0.1, 0.4),
    },
  },
  mistral: {
    source: "https://docs.mistral.ai/inference/pricing",
    checkedOn: "2027-01-01",
    prices: {
      // The ids of each model are on its own page under https://docs.mistral.ai/models/.
      "mistral-large-4": usd(0.7, 2.1),
      "mistral-large-4-0": usd(0.7, 2.1),
      "mistral-small-2603": usd(0.15, 0.6),
    },
  },
  deepseek: {
    source: "https://api-docs.deepseek.com/quick_start/pricing",
    checkedOn: "2027-01-01",
    prices: {
      // Peak price (half of it off-peak).
      "deepseek-flash": usd(0.3, 1.2),
      "deepseek-v4-pro": usd(1.32, 3.96),
    },
  },
  groq: {
    source: "https://console.groq.com/docs/models",
    checkedOn: "2027-01-01",
    prices: {
      "openai/gpt-oss-120b": usd(0.33, 0.71),
      "openai/gpt-oss-20b": usd(0.17, 0.36),
      "openai/gpt-oss-safeguard-20b": usd(0.17, 0.36),
      "meta-llama/llama-prompt-guard-2-22m": usd(0.03, 0.03),
      "meta-llama/llama-prompt-guard-2-86m": usd(0.04, 0.04),
      "qwen/qwen3.8-27b": usd(0.8, 4),
    },
  },
};

// The providers whose ids are their own (an aggregator writes `author/model`, and charges its own price for it).
const FIRST_PARTY = ["anthropic", "openai", "gemini", "mistral", "deepseek"] as const;

/** The table's price for an id, by the provider that serves it; without one, only the ids of first-party providers. */
export function knownPrice(model: string, provider?: string): ModelPrice | undefined {
  if (provider === undefined && model.includes("/")) return undefined;
  const names = provider === undefined ? FIRST_PARTY : [provider];
  for (const name of names) {
    if (!Object.hasOwn(KNOWN_PRICES, name)) continue;
    const { prices } = KNOWN_PRICES[name as keyof typeof KNOWN_PRICES];
    if (Object.hasOwn(prices, model)) return prices[model];
  }
  return undefined;
}

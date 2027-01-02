import { createFallback, type FallbackOptions } from "./fallback.ts";
import {
  defaultPricing,
  pricingFor,
  UnknownPriceError,
  type CachedTokens,
  type Pricing,
} from "./pricing.ts";
import { AiProviderError, type AiProvider } from "./types.ts";

export type { FallbackEvent, FallbackOptions } from "./fallback.ts";

// Several providers behind one. A route is a name of yours ("fast", "writer") with the models that serve it, in order of
// preference; an assistant names the route and never learns who answered. The rest of the package sees a plain `AiProvider`.

export interface ModelTarget<Name extends string = string> {
  /** One of the declared providers. */
  provider: Name;
  /** The model, as that provider calls it. */
  model: string;
}

export interface ModelRouterOptions<
  Name extends string,
  Route extends string,
> extends FallbackOptions {
  providers: Record<Name, AiProvider>;
  /** First the preferred one; the others are tried in order when nothing was charged by the ones before. */
  routes: Record<Route, readonly ModelTarget<NoInfer<Name>>[]>;
  /** Used by an assistant that names no model. */
  defaultRoute: NoInfer<Route>;
  /** Prices of the models of the targets. Absent: each provider's own, then the default. */
  pricing?: Pricing;
}

export interface ModelRouter extends AiProvider {
  /**
   * Prices by route, for `AnswerDeps.pricing`: a route costs what its dearest target does, so a reservation covers whichever
   * answers. What a call really cost is told by the call, with the price of the model that served it.
   */
  readonly pricing: Pricing;
}

/** What a turn left to be handed back, and to whom: another provider would not understand it. */
interface OwnedReplay {
  owner: string;
  replay: unknown;
}

const nameOf = ({ provider, model }: ModelTarget) => `${provider}/${model}`;

/** What an answered call cost. A call made straight to the router for a model without a price has already been paid for: no cost is said. */
function costOf(
  pricing: Pricing,
  model: string,
  input: number,
  output: number,
  cached: CachedTokens,
): number | undefined {
  try {
    return pricing.costMicros(model, input, output, cached);
  } catch (error) {
    if (error instanceof UnknownPriceError) return undefined;
    throw error;
  }
}

export function createModelRouter<Name extends string, Route extends string>(
  options: ModelRouterOptions<Name, Route>,
): ModelRouter {
  const routes = new Map<string, readonly (ModelTarget<Name> & { name: string })[]>();
  for (const [route, targets] of Object.entries<readonly ModelTarget<Name>[]>(options.routes)) {
    if (targets.length === 0) throw new Error(`route "${route}": name at least one target`);
    for (const { provider } of targets)
      if (!Object.hasOwn(options.providers, provider))
        throw new Error(`route "${route}": provider "${provider}" is not declared in providers`);
    routes.set(
      route,
      targets.map((target) => ({ ...target, name: nameOf(target) })),
    );
  }
  if (!routes.has(options.defaultRoute))
    throw new Error(`defaultRoute "${options.defaultRoute}" is not one of the routes`);
  const inOrder = createFallback(options);
  const pricingOf = (provider: Name): Pricing =>
    pricingFor(options.providers[provider], options.pricing);
  /** The dearest of what the targets of a route cost; a name that is not a route is a model of its own. */
  const dearest = (model: string, cost: (pricing: Pricing, model: string) => number): number => {
    const targets = routes.get(model);
    if (!targets) return cost(options.pricing ?? defaultPricing, model);
    return Math.max(...targets.map((target) => cost(pricingOf(target.provider), target.model)));
  };

  return {
    defaultModel: options.defaultRoute,
    pricing: {
      priceOf: (model) => ({
        inputUsdMicrosPerMillionTokens: dearest(
          model,
          (pricing, served) => pricing.priceOf(served).inputUsdMicrosPerMillionTokens,
        ),
        outputUsdMicrosPerMillionTokens: dearest(
          model,
          (pricing, served) => pricing.priceOf(served).outputUsdMicrosPerMillionTokens,
        ),
      }),
      costMicros: (model, input, output, cached) =>
        dearest(model, (pricing, served) => pricing.costMicros(served, input, output, cached)),
      estimateCostMicros: (model, characters, output) =>
        dearest(model, (pricing, served) => pricing.estimateCostMicros(served, characters, output)),
      async load(model) {
        const targets = routes.get(model) ?? [];
        await Promise.all(targets.map((target) => pricingOf(target.provider).load?.(target.model)));
      },
    },
    async complete(request, call = {}) {
      const targets = routes.get(request.model);
      if (!targets)
        throw new AiProviderError("model_unknown", `no route is named "${request.model}"`);
      return inOrder(
        targets,
        async ({ provider, model }) => {
          const messages = request.messages.map((message) => {
            if (message.role === "tool" || message.replay === undefined) return message;
            const { replay: held, ...rest } = message;
            const { owner, replay } = held as OwnedReplay;
            return owner === provider ? { ...rest, replay } : rest;
          });
          let hasText = false;
          const onText =
            call.onText &&
            ((text: string) => {
              hasText = text !== "";
              call.onText?.(text);
            });
          try {
            const result = await options.providers[provider].complete(
              { ...request, model, messages },
              { ...call, onText },
            );
            const { inputTokens, outputTokens } = result;
            const costMicros =
              result.costMicros === undefined && inputTokens !== null && outputTokens !== null
                ? costOf(pricingOf(provider), model, inputTokens, outputTokens, result)
                : undefined;
            return {
              ...result,
              ...(costMicros === undefined ? {} : { costMicros }),
              ...(result.replay === undefined
                ? {}
                : { replay: { owner: provider, replay: result.replay } satisfies OwnedReplay }),
            };
          } catch (error) {
            // Words of a call that failed are taken back before another one writes.
            if (hasText) call.onText?.("");
            throw error;
          }
        },
        request.model,
        call.signal,
      );
    },
  };
}

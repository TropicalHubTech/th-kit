import { AiProviderError, MAYBE_CHARGED, type AiErrorCode } from "./types.ts";

/** Told when a target failed and the next one is about to be tried. Names and a code only: never what was asked. */
export interface FallbackEvent {
  /** The route asked for, when there are routes. */
  route?: string;
  from: string;
  to: string;
  code: AiErrorCode;
}

export interface FallbackOptions {
  /** A target that failed is tried last for this long, so an outage does not cost its wait on every call. Default 30 s. */
  cooldownMs?: number;
  onFallback?: ((event: FallbackEvent) => void) | undefined;
  now?: () => number;
}

/**
 * Runs the same work on each target in order until one answers. It moves on only when nothing was charged: after a timeout or an
 * answer that could not be read the model may have run, and asking another one would pay twice for the same work.
 */
export function createFallback(options: FallbackOptions) {
  const cooldownMs = options.cooldownMs ?? 30_000;
  const now = options.now ?? Date.now;
  const restingUntil = new Map<string, number>();
  const isResting = (name: string) => (restingUntil.get(name) ?? 0) > now();
  return async <Target extends { name: string }, Result>(
    targets: readonly Target[],
    run: (target: Target) => Promise<Result>,
    route?: string,
    signal?: AbortSignal,
  ): Promise<Result> => {
    const order = [
      ...targets.filter(({ name }) => !isResting(name)),
      ...targets.filter(({ name }) => isResting(name)),
    ];
    for (const [index, target] of order.entries()) {
      try {
        const result = await run(target);
        restingUntil.delete(target.name);
        return result;
      } catch (error) {
        if (!(error instanceof AiProviderError) || MAYBE_CHARGED.includes(error.code)) throw error;
        restingUntil.set(target.name, now() + cooldownMs);
        const next = order[index + 1];
        if (!next || signal?.aborted) throw error;
        try {
          options.onFallback?.({
            ...(route === undefined ? {} : { route }),
            from: target.name,
            to: next.name,
            code: error.code,
          });
        } catch {
          // Whoever listens never breaks the call.
        }
      }
    }
    throw new AiProviderError("not_configured", "no target to try");
  };
}

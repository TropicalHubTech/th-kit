import type { AiProviderError } from "./types.ts";

// What an error says about a limit, read from the answers that carry it and handed on by whoever builds an error from another.

export type LimitFields = Pick<AiProviderError, "retryAt" | "limitWindow" | "isUsageLimit">;

/** The last instant a `Date` can hold: anything past it is not an hour. */
export const isInstant = (value: number): boolean =>
  Number.isFinite(value) && value > 0 && value <= 8.64e15;

/** The limit fields an error carries, only the ones that are set. */
export function limitFieldsOf(source: unknown): LimitFields {
  if (typeof source !== "object" || source === null) return {};
  const { retryAt, limitWindow, isUsageLimit } = source as LimitFields;
  return {
    ...(retryAt === undefined ? {} : { retryAt }),
    ...(limitWindow === undefined ? {} : { limitWindow }),
    ...(isUsageLimit === undefined ? {} : { isUsageLimit }),
  };
}

/** `Retry-After` is seconds or an HTTP date. An hour that already passed (`0` included) names nothing to wait for. */
function instantOf(header: string | null): number | undefined {
  const value = header?.trim() ?? "";
  const now = Date.now();
  const at = /^\d+$/.test(value)
    ? now + Number(value) * 1000
    : /^[a-z]{3}/i.test(value)
      ? Date.parse(value)
      : Number.NaN;
  return isInstant(at) && at > now ? at : undefined;
}

/** On a 429, the error says until when the service asked to wait. */
export function withRetryAfter(error: AiProviderError, response: Response): AiProviderError {
  if (response.status !== 429) return error;
  const retryAt = instantOf(response.headers.get("retry-after"));
  if (retryAt !== undefined) error.retryAt = retryAt;
  return error;
}

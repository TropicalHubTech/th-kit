/** Small numeric helpers of the health module: pure, no clock, no DOM. */

/** Keeps only finite numbers (`NaN`, `Infinity` and non-numbers are dropped). */
export function finiteNumbers(values: readonly unknown[]): number[] {
  return values.filter(
    (value): value is number => typeof value === "number" && Number.isFinite(value),
  );
}

/** Rounds to one decimal place. */
export function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

/** Rounds to two decimal places. */
export function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function sortedCopy(values: readonly unknown[]): number[] {
  return finiteNumbers(values).sort((a, b) => a - b);
}

/**
 * Nearest-rank percentile: the value at rank `ceil(p / 100 * n)` of the sorted
 * values (`p` 0 gives the minimum, 100 the maximum). Does not mutate the input;
 * non-finite values are ignored; empty gives `undefined`.
 *
 * @example
 * percentile([10, 20, 30, 40], 50) // 20
 */
export function percentile(values: readonly unknown[], p: number): number | undefined {
  const sorted = sortedCopy(values);
  if (sorted.length === 0) return undefined;
  const rank = Math.ceil((Math.min(100, Math.max(0, p)) / 100) * sorted.length);
  return sorted[Math.min(sorted.length, Math.max(1, rank)) - 1];
}

/** Count, p50, p75, p95 and max of a series. */
export type Distribution = {
  n: number;
  p50: number;
  p75: number;
  p95: number;
  max: number;
};

/** Summarizes a series; `undefined` when it has no finite value. */
export function distribution(values: readonly unknown[]): Distribution | undefined {
  const sorted = sortedCopy(values);
  if (sorted.length === 0) return undefined;
  return {
    n: sorted.length,
    p50: percentile(sorted, 50) as number,
    p75: percentile(sorted, 75) as number,
    p95: percentile(sorted, 95) as number,
    max: sorted[sorted.length - 1] as number,
  };
}

/** True median (mean of the two middle values for an even count); `undefined` when empty. */
export function median(values: readonly unknown[]): number | undefined {
  const sorted = sortedCopy(values);
  if (sorted.length === 0) return undefined;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? (sorted[middle] as number)
    : ((sorted[middle - 1] as number) + (sorted[middle] as number)) / 2;
}

/** Median absolute deviation around `center` (the median by default); `undefined` when empty. */
export function medianAbsoluteDeviation(
  values: readonly unknown[],
  center: number | undefined = median(values),
): number | undefined {
  if (center === undefined) return undefined;
  return median(finiteNumbers(values).map((value) => Math.abs(value - center)));
}

/** Least-squares slope of `y` over `x`; `undefined` with fewer than 2 points or no spread in `x`. */
export function linearSlope(points: ReadonlyArray<readonly [number, number]>): number | undefined {
  if (points.length < 2) return undefined;
  const n = points.length;
  const meanX = points.reduce((sum, [x]) => sum + x, 0) / n;
  const meanY = points.reduce((sum, [, y]) => sum + y, 0) / n;
  let covariance = 0;
  let variance = 0;
  for (const [x, y] of points) {
    covariance += (x - meanX) * (y - meanY);
    variance += (x - meanX) ** 2;
  }
  return variance === 0 ? undefined : covariance / variance;
}

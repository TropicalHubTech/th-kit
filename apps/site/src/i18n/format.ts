import { ui } from "../content/index.ts";
import type { Measurement } from "../data/types.ts";
import type { Locale } from "./locales.ts";

/** A measured value in the locale's number format, scaled the way the README shows it. */
export function formatMeasurement(
  measurement: Measurement,
  locale: Locale,
): { number: string; unit: string } {
  const { value, unit, divisor, decimals } = measurement;
  const number = new Intl.NumberFormat(locale, {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(value / divisor);
  const units = ui[locale].units;
  if (unit === "µs") return { number, unit: divisor === 1000 ? "ms" : "µs" };
  if (unit === "ms") return { number, unit: divisor === 1000 ? "s" : "ms" };
  if (unit === "bytes") return { number, unit: divisor === 1000 ? "KB" : units.bytes };
  return { number, unit: divisor === 1_000_000 ? units.millionPerSecond : units.perSecond };
}

/** A size in kilobytes (1 KB = 1000 bytes, one decimal), the way the READMEs print it. */
export function formatKilobytes(bytes: number, locale: Locale): string {
  const number = new Intl.NumberFormat(locale, {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  }).format(bytes / 1000);
  return `${number} KB`;
}

/** The size that stands for a package: its main entry point, or its first measured bundle. */
export function mainSize<T extends { entryPoint: string | null; gzipBytes: number }>(
  sizes: readonly T[],
  name: string,
): T | undefined {
  return sizes.find((size) => size.entryPoint === name) ?? sizes[0];
}

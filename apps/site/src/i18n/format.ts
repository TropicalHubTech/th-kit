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

import type { KitPackage } from "../../data/types.ts";

/** A value measured by a package's benchmark, found by its path in docs/bench-latest.json. */
export function measured(packages: readonly KitPackage[], slug: string, path: string): number {
  const value = packages
    .find((pkg) => pkg.slug === slug)
    ?.performance?.rows.flatMap((row) => row.measurements)
    .find((measurement) => measurement.path === path)?.value;
  if (value === undefined)
    throw new Error(
      `The home page shows "${path}" of ${slug}, but its README no longer publishes it. Update apps/site/src/features/home/KitNumbers.astro.`,
    );
  return value;
}

import type { KitContent, PackageContent } from "../content/index.ts";
import type { Locale } from "../i18n/locales.ts";

/** Text taken from the repository, which is written in English. Pages label it as such. */
export interface EnglishText {
  contentLanguage: "en";
}

export interface KitData {
  kit: KitFacts;
  packages: KitPackage[];
}

export interface KitFacts {
  repositoryUrl: string;
  license: string;
  skillsInstallCommand: string;
  llmsUrl: string;
  llmsFullUrl: string;
  environment: BenchmarkEnvironment;
  content: Record<Locale, KitContent>;
}

export interface BenchmarkEnvironment {
  cpu: string;
  threads: number;
  ramGb: number;
  bun: string;
  postgres: string;
  repeats: number;
}

export interface KitPackage {
  slug: string;
  name: string;
  version: string;
  /** The `description` of package.json, in English. */
  summary: string;
  installCommand: string;
  /** Import specifiers, such as `@scope/name/testing`. */
  entryPoints: string[];
  /** Slugs of the kit packages it depends on. */
  dependencies: string[];
  /** Slugs of the kit packages that depend on it. */
  dependents: string[];
  readme: Readme;
  example: CodeExample;
  /** `null` only for a package that was never released and has a pending changeset. */
  changelog: ChangelogEntry | null;
  sizes: EntrySize[];
  performance: Performance | null;
  /** Names of the exported conformance suites and matrices. Empty when there is none. */
  conformanceSuites: string[];
  links: PackageLinks;
  content: Record<Locale, PackageContent>;
}

export interface Readme extends EnglishText {
  /** Without the title block, with relative links pointing to GitHub. */
  html: string;
  url: string;
}

export interface CodeExample extends EnglishText {
  code: string;
  codeLanguage: string;
  sourceUrl: string;
}

export interface ChangelogEntry extends EnglishText {
  version: string;
  html: string;
  url: string;
}

export interface EntrySize {
  /** The key in docs/size-latest.json. */
  key: string;
  /** The import specifier, or `null` for a bundle that is not an export (a CLI or a lazy table). */
  entryPoint: string | null;
  gzipBytes: number;
  budgetBytes: number;
}

export interface Performance extends EnglishText {
  /** Runtime measurements. Sizes live in `KitPackage.sizes`. */
  rows: PerformanceRow[];
  /** HTML paragraphs with the conditions and caveats. Always show them beside the numbers. */
  notes: string[];
}

export interface PerformanceRow {
  label: string;
  /** The README sentence with the numbers taken from the benchmark JSON. May hold inline HTML. */
  html: string;
  measurements: Measurement[];
}

export type Unit = "µs" | "ms" | "bytes" | "per-second";

export interface Measurement {
  /** The path in docs/bench-latest.json. */
  path: string;
  /** The raw value of the JSON. */
  value: number;
  unit: Unit;
  /** The scale the README shows it in (1, 1000 or 1000000). Use `formatMeasurement`. */
  divisor: number;
  decimals: number;
}

export interface PackageLinks {
  npm: string;
  github: string;
  llms: string;
  llmsFull: string;
  skill: string | null;
  changelog: string | null;
}

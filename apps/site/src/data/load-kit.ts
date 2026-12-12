import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { content as siteContent, contentFolder, type LocaleContent } from "../content/index.ts";
import { type Locale, locales } from "../i18n/locales.ts";
import {
  firstCode,
  type LinkContext,
  renderMarkdown,
  sectionsOf,
  withoutTitle,
} from "./markdown.ts";
import { fillMarkers, type Measured, readPerformance } from "./performance.ts";
import { findRepositoryRoot, readJson, readText, SiteDataError } from "./source.ts";
import type {
  BenchmarkEnvironment,
  ChangelogEntry,
  EntrySize,
  KitData,
  KitPackage,
} from "./types.ts";

interface Manifest {
  name?: string;
  version?: string;
  description?: string;
  license?: string;
  private?: boolean;
  bin?: unknown;
  repository?: { url: string; directory: string };
  exports?: Record<string, unknown>;
  dependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
}

interface SizeFile {
  sizes: Record<string, { gzipBytes: number; budgetBytes: number }>;
}

interface BenchFile {
  repeats: number;
  environment: { cpu: string; threads: number; ramGb: number; bun: string };
  queue: { postgres: string };
}

export interface LoadOptions {
  root?: string;
  content?: Record<Locale, LocaleContent>;
}

interface Source {
  slug: string;
  folder: string;
  manifest: Manifest & { name: string; version: string; description: string };
}

function readSources(root: string): Source[] {
  return readdirSync(join(root, "packages"), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()
    .flatMap((slug) => {
      const folder = `packages/${slug}`;
      const manifest = readJson<Manifest>(root, `${folder}/package.json`, "add the manifest.");
      if (manifest.private) return [];
      const { name, version, description } = manifest;
      if (!name || !version || !description || !manifest.repository)
        throw new SiteDataError(
          `${folder}/package.json needs "name", "version", "description" and "repository".`,
        );
      return [{ slug, folder, manifest: { ...manifest, name, version, description } }];
    });
}

function readChangelog(root: string, source: Source, context: LinkContext): ChangelogEntry | null {
  const { folder, manifest } = source;
  const file = `${folder}/CHANGELOG.md`;
  if (!existsSync(join(root, file))) {
    const pending = readdirSync(join(root, ".changeset"))
      .filter((name) => name.endsWith(".md"))
      .some((name) => readText(root, `.changeset/${name}`, "").includes(`"${manifest.name}":`));
    if (pending) return null;
    throw new SiteDataError(`${file} is missing: add a changeset for ${manifest.name}.`);
  }
  const [, latest] = readText(root, file, "").split(/^## /m);
  const newline = latest?.indexOf("\n") ?? -1;
  const version = latest?.slice(0, newline).trim();
  if (!latest || version !== manifest.version)
    throw new SiteDataError(
      `${file} must start with "## ${manifest.version}", the version of package.json: run \`bun run version-packages\`.`,
    );
  return {
    contentLanguage: "en",
    version,
    html: renderMarkdown(latest.slice(newline + 1), context),
    url: `${context.repositoryUrl}/blob/${context.branch}/${file}`,
  };
}

/**
 * The shortest of the README quick start and the `examples/` files that are about this package: they import it, and every
 * other kit package they import is one of its dependencies.
 */
function shortestExample(
  root: string,
  quickStart: { code: string; codeLanguage: string; file: string },
  name: string,
  dependencyNames: string[],
): { code: string; codeLanguage: string; file: string } {
  const allowed = new Set([name, ...dependencyNames]);
  const candidates = readdirSync(join(root, "examples"))
    .filter((file) => file.endsWith(".ts") && !file.endsWith(".test.ts"))
    .sort()
    .flatMap((file) => {
      const code = readText(root, `examples/${file}`, "").trim();
      const imported = [...code.matchAll(/from "(@[^/"]+\/[^/"]+)[^"]*"/g)].map(
        (match) => match[1] as string,
      );
      const isAboutIt = imported.includes(name) && imported.every((other) => allowed.has(other));
      return isAboutIt ? [{ code, codeLanguage: "ts", file: `examples/${file}` }] : [];
    });
  const lines = (example: { code: string }) => example.code.split("\n").length;
  return candidates.reduce(
    (best, candidate) => (lines(candidate) < lines(best) ? candidate : best),
    quickStart,
  );
}

function conformanceSuitesOf(root: string, folder: string): string[] {
  const base = join(root, folder, "src");
  return (readdirSync(base, { recursive: true }) as string[])
    .filter((file) => file.endsWith(".ts") && !file.endsWith(".test.ts"))
    .flatMap((file) =>
      [
        ...readText(root, `${folder}/src/${file}`, "").matchAll(
          /^export (?:async )?(?:function|const) (run\w*(?:Conformance|Matrix))\b/gm,
        ),
      ].map((match) => match[1] as string),
    )
    .sort();
}

function contentOf(content: Record<Locale, LocaleContent>, slug: string): KitPackage["content"] {
  return Object.fromEntries(
    locales.map((locale) => {
      const entry = content[locale].packages[slug];
      if (!entry)
        throw new SiteDataError(
          `no ${locale} content for "${slug}": add the "${slug}" entry to apps/site/src/content/${contentFolder[locale]}/packages.ts.`,
        );
      return [locale, entry];
    }),
  ) as KitPackage["content"];
}

/** Reads everything the site shows from the repository files. Throws a `SiteDataError` that says what to fix. */
export function loadKit(options: LoadOptions = {}): KitData {
  const root = options.root ?? findRepositoryRoot();
  const content = options.content ?? siteContent;
  const sources = readSources(root);
  const slugs = new Set(sources.map((source) => source.slug));
  const slugByName = new Map(sources.map((source) => [source.manifest.name, source.slug]));
  for (const locale of locales)
    for (const slug of Object.keys(content[locale].packages))
      if (!slugs.has(slug))
        throw new SiteDataError(
          `${locale} content has "${slug}" but there is no such package: remove it from apps/site/src/content/${contentFolder[locale]}/packages.ts.`,
        );

  const size = readJson<SizeFile>(root, "docs/size-latest.json", "run `bun run size`.");
  const bench = readJson<BenchFile>(root, "docs/bench-latest.json", "run `bun run bench`.");
  const measured: Measured = { bench, size };
  for (const key of Object.keys(size.sizes))
    if (!slugs.has(key.split("/")[0] as string))
      throw new SiteDataError(
        `docs/size-latest.json has "${key}" but there is no such package: run \`bun run size\`.`,
      );
  const { baseBranch } = readJson<{ baseBranch: string }>(
    root,
    ".changeset/config.json",
    "restore the changesets config.",
  );

  const dependenciesOf = ({ manifest }: Source): string[] =>
    Object.keys({ ...manifest.dependencies, ...manifest.peerDependencies })
      .flatMap((name) => slugByName.get(name) ?? [])
      .sort();

  const packages = sources.map((source): KitPackage => {
    const { slug, folder, manifest } = source;
    const { name } = manifest;
    const repositoryUrl = (manifest.repository?.url ?? "").replace(/^git\+|\.git$/g, "");
    const context: LinkContext = { root, folder, repositoryUrl, branch: baseBranch };
    const blob = (file: string) => `${repositoryUrl}/blob/${baseBranch}/${folder}/${file}`;
    const required = (file: string, fix: string) => {
      readText(root, `${folder}/${file}`, fix);
      return blob(file);
    };
    const readme = readText(root, `${folder}/README.md`, "write the package README.");
    const sections = sectionsOf(readme);

    const quickStart =
      firstCode(sections, /quick start/i) ??
      (manifest.bin ? firstCode(sections, /install/i) : undefined);
    if (!quickStart)
      throw new SiteDataError(
        `${folder}/README.md needs a "## Quick start" section with a fenced code block.`,
      );
    const example = shortestExample(
      root,
      {
        code: quickStart.text,
        codeLanguage: quickStart.lang ?? "text",
        file: `${folder}/README.md`,
      },
      name,
      dependenciesOf(source).map(
        (dependency) => sources.find((other) => other.slug === dependency)!.manifest.name,
      ),
    );

    const installLine = sections
      .filter((section) => /install/i.test(section.title))
      .flatMap((section) => section.tokens)
      .flatMap((token) => (token.type === "code" ? String(token["text"]).split("\n") : []))
      .map((line) => line.replace(/\s*#.*$/, "").trim())
      .find((line) => line.startsWith("bun add ") && line.split(" ").includes(name));

    const entryPoints = Object.keys(manifest.exports ?? {})
      .filter((subpath) => subpath !== "./package.json")
      .map((subpath) => `${name}${subpath.slice(1)}`);

    const sizes: EntrySize[] = Object.entries(size.sizes)
      .filter(([key]) => key.split("/")[0] === slug)
      .map(([key, entry]) => {
        const specifier = `${name}${key.slice(slug.length)}`;
        return {
          key,
          entryPoint: entryPoints.includes(specifier) ? specifier : null,
          ...entry,
        };
      });
    if (sizes.length === 0)
      throw new SiteDataError(
        `no size for "${slug}": add a budget to scripts/measure-size.ts and run \`bun run size\`.`,
      );

    const changelog = readChangelog(root, source, context);
    const skillsFolder = join(root, folder, "skills");
    const [skill] = existsSync(skillsFolder) ? readdirSync(skillsFolder).sort() : [];

    return {
      slug,
      name,
      version: manifest.version,
      summary: manifest.description,
      installCommand: installLine ?? `bun add ${name}`,
      entryPoints,
      dependencies: dependenciesOf(source),
      dependents: sources
        .filter((other) => dependenciesOf(other).includes(slug))
        .map((other) => other.slug),
      readme: {
        contentLanguage: "en",
        html: renderMarkdown(
          fillMarkers(withoutTitle(readme), measured, `${folder}/README.md`).filled,
          context,
        ),
        url: blob("README.md"),
      },
      example: {
        contentLanguage: "en",
        code: example.code,
        codeLanguage: example.codeLanguage,
        sourceUrl: `${repositoryUrl}/blob/${baseBranch}/${example.file}`,
      },
      changelog,
      sizes,
      performance: readPerformance(sections, measured, context),
      conformanceSuites: conformanceSuitesOf(root, folder),
      links: {
        npm: `https://www.npmjs.com/package/${name}`,
        github: `${repositoryUrl}/tree/${baseBranch}/${folder}`,
        llms: required("llms.txt", "run `bun run docs:agents`."),
        llmsFull: required("llms-full.txt", "run `bun run docs:agents`."),
        skill: skill ? required(`skills/${skill}/SKILL.md`, "write the skill.") : null,
        changelog: changelog?.url ?? null,
      },
      content: contentOf(content, slug),
    };
  });

  const [first] = sources;
  if (!first) throw new SiteDataError("no publishable package under packages/.");
  const repositoryUrl = (first.manifest.repository?.url ?? "").replace(/^git\+|\.git$/g, "");
  const rootReadme = readText(root, "README.md", "restore the root README.");
  const skillsCommand = firstCode(sectionsOf(rootReadme), /skills/i);
  if (!skillsCommand)
    throw new SiteDataError('README.md needs a "Skills" section with the install command.');
  const environment: BenchmarkEnvironment = {
    cpu: bench.environment.cpu,
    threads: bench.environment.threads,
    ramGb: bench.environment.ramGb,
    bun: bench.environment.bun,
    postgres: bench.queue.postgres,
    repeats: bench.repeats,
  };

  return {
    kit: {
      repositoryUrl,
      license: first.manifest.license ?? "MIT",
      skillsInstallCommand: skillsCommand.text.trim(),
      llmsUrl: `${repositoryUrl}/blob/${baseBranch}/llms.txt`,
      llmsFullUrl: `${repositoryUrl}/blob/${baseBranch}/llms-full.txt`,
      environment,
      content: { "pt-BR": content["pt-BR"].kit, en: content.en.kit },
    },
    packages,
  };
}

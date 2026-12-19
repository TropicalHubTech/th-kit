/**
 * `th-audit guide [area|--list] [--json]`: prints the guide of one area of the
 * package, from the version installed in the project (no network). Falls back
 * to the one this command came with.
 */
import { readIfExists, type CliFileSystem } from "./files.ts";
import {
  ancestors,
  joinPath,
  PACKAGE_NAME,
  projectContext,
  SKILL_NAME,
  type ProjectContext,
} from "./project.ts";
import { parseFlags, type CliDeps, type Console } from "./shared.ts";

export const GUIDE_USAGE =
  "Uso: th-audit guide [área] [--list] [--json]   (ex.: th-audit guide browser)";

export type GuideSource = "installed" | "bundled";

export type GuideRoot = {
  source: GuideSource;
  /** Folder of the package the guides are read from. */
  root: string;
  packageVersion: string;
};

const guideFolder = (root: string): string => joinPath(root, "skills", SKILL_NAME, "references");

/** `browser`, and the names of when each area was a package: `audit-browser`, `@tropicalhub/audit-transport-otel`. */
export const normalizeArea = (input: string): string =>
  input
    .trim()
    .replace(/^@tropicalhub\//, "")
    .replace(/^audit-(transport-)?/, "");

/** Areas with a guide in the package at `root`, in alphabetical order. */
export async function guideNames(fs: CliFileSystem, root: string): Promise<string[]> {
  try {
    return (await fs.readdir(guideFolder(root)))
      .filter((entry) => entry.endsWith(".md"))
      .map((entry) => entry.slice(0, -3))
      .sort();
  } catch {
    return [];
  }
}

async function versionAt(fs: CliFileSystem, root: string): Promise<string | undefined> {
  const manifest = await readIfExists(fs, joinPath(root, "package.json"));
  if (manifest === undefined) return undefined;
  try {
    const { version } = JSON.parse(manifest) as { version?: unknown };
    return typeof version === "string" ? version : "unknown";
  } catch {
    return "unknown";
  }
}

/** The package installed in the project when there is one, otherwise the one of this command. */
export async function resolveGuides(context: ProjectContext): Promise<GuideRoot> {
  for (const folder of ancestors(context.cwd)) {
    const root = joinPath(folder, "node_modules", PACKAGE_NAME);
    const packageVersion = await versionAt(context.fs, root);
    if (packageVersion === undefined || (await guideNames(context.fs, root)).length === 0) continue;
    return { source: "installed", root, packageVersion };
  }
  return {
    source: "bundled",
    root: context.packageRoot,
    packageVersion: (await versionAt(context.fs, context.packageRoot)) ?? "unknown",
  };
}

export async function runGuide(
  rest: readonly string[],
  deps: CliDeps,
  io: Console,
): Promise<number> {
  const parsed = parseFlags(rest, {
    booleans: ["--list", "--json"],
    values: [],
  });
  if ("help" in parsed) {
    io.out(GUIDE_USAGE);
    return 0;
  }
  if ("error" in parsed) return io.fail(`${parsed.error}\n${GUIDE_USAGE}`);
  const context = projectContext(deps);
  const json = parsed.booleans.has("--json");
  const { source, root, packageVersion } = await resolveGuides(context);
  const names = await guideNames(context.fs, root);
  const about = { version: 2, package: PACKAGE_NAME, packageVersion, source };
  const requested = parsed.positionals[0];

  if (parsed.booleans.has("--list") || requested === undefined) {
    if (json) {
      io.out(JSON.stringify({ ...about, guides: names }, null, 2));
    } else {
      io.out(
        `Guias de ${PACKAGE_NAME} ${packageVersion} (use: npx -p ${PACKAGE_NAME} th-audit guide <área>):`,
      );
      for (const name of names) io.out(`  ${name}`);
    }
    return 0;
  }

  const area = normalizeArea(requested);
  const path = joinPath(guideFolder(root), `${area}.md`);
  const content = names.includes(area) ? await readIfExists(context.fs, path) : undefined;
  if (content === undefined) {
    return io.fail(
      `Sem guia para "${requested}". Áreas com guia: ${names.join(", ") || "(nenhuma)"}.`,
    );
  }
  if (json) {
    io.out(JSON.stringify({ ...about, guide: area, path, content }, null, 2));
    return 0;
  }
  if (source === "bundled") {
    deps.stderr.write(
      `ℹ️  ${PACKAGE_NAME} não está instalado neste projeto: guia da versão ${packageVersion}, a deste comando.\n`,
    );
  }
  io.out(content.trimEnd());
  return 0;
}

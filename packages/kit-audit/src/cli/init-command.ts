/**
 * `th-audit init [--file AGENTS.md|CLAUDE.md] [--dry-run] [--skill]`: adds a
 * short th-audit block to the project's agent file, between markers
 * (idempotent: an existing block is updated). With `--skill` it also copies
 * the Claude Code skill to `.claude/skills/tropicalhub-kit-audit/`; with `--config` it
 * creates an example `th-audit.config.json` (never overwrites). No network, no token.
 */
import { dirname } from "node:path";
import { CONFIG_FILE, EXAMPLE_CONFIG } from "./config.ts";
import { readIfExists } from "./files.ts";
import { guideNames } from "./guide-command.ts";
import {
  applyInitBlock,
  renderInitBlock,
  renderPolicyBlock,
  type InitAction,
} from "./init-block.ts";
import { joinPath, projectContext, SKILL_NAME } from "./project.ts";
import { parseFlags, type CliDeps, type Console } from "./shared.ts";

export const INIT_USAGE =
  "Uso: th-audit init [--file AGENTS.md|CLAUDE.md] [--dry-run] [--skill] [--config]";

const FILES = ["AGENTS.md", "CLAUDE.md"];
const SKILLS = joinPath(".claude", "skills");
const SKILL_FOLDER = joinPath(SKILLS, SKILL_NAME);
/** Where the skill was before the packages became one. */
const OLD_SKILL = joinPath(SKILLS, "th-audit");

const LABELS: Record<InitAction, string> = {
  created: "criado",
  updated: "atualizado",
  appended: "bloco acrescentado em",
  unchanged: "sem mudanças em",
};

export async function readCliVersion(context: ReturnType<typeof projectContext>): Promise<string> {
  const manifest = await readIfExists(context.fs, joinPath(context.packageRoot, "package.json"));
  try {
    const parsed = JSON.parse(manifest ?? "{}") as { version?: unknown };
    return typeof parsed.version === "string" ? parsed.version : "unknown";
  } catch {
    return "unknown";
  }
}

/** The packaged skill, by path inside its folder; `undefined` when it did not come along. */
async function skillFiles(
  context: ReturnType<typeof projectContext>,
): Promise<Map<string, string> | undefined> {
  const root = joinPath(context.packageRoot, "skills", SKILL_NAME);
  const main = await readIfExists(context.fs, joinPath(root, "SKILL.md"));
  if (main === undefined) return undefined;
  const files = new Map([["SKILL.md", main]]);
  for (const name of await guideNames(context.fs, context.packageRoot)) {
    const path = joinPath("references", `${name}.md`);
    files.set(path, await context.fs.readFile(joinPath(root, path)));
  }
  return files;
}

export async function runInit(
  rest: readonly string[],
  deps: CliDeps,
  io: Console,
): Promise<number> {
  const parsed = parseFlags(rest, {
    booleans: ["--dry-run", "--skill", "--config"],
    values: ["--file"],
  });
  if ("help" in parsed) {
    io.out(INIT_USAGE);
    return 0;
  }
  if ("error" in parsed) return io.fail(`${parsed.error}\n${INIT_USAGE}`);
  const fileName = parsed.values.get("--file") ?? "AGENTS.md";
  if (!FILES.includes(fileName)) {
    return io.fail(`--file aceita ${FILES.join(" ou ")}.\n${INIT_USAGE}`);
  }
  const dryRun = parsed.booleans.has("--dry-run");
  const context = projectContext(deps);
  const prefix = dryRun ? "(simulação) " : "";
  const block = renderInitBlock(await readCliVersion(context));

  const target = joinPath(context.cwd, fileName);
  const policy = renderPolicyBlock();
  const result = applyInitBlock(await readIfExists(context.fs, target), block, policy);
  if ("error" in result) return io.fail(`${fileName}: ${result.error}`);
  if (result.action !== "unchanged" && !dryRun) {
    await context.fs.writeFile(target, result.text);
  }
  io.out(`✅ ${prefix}${LABELS[result.action]} ${fileName}`);
  io.out(
    `✅ ${prefix}política do projeto ${result.policyAction === "created" ? "criada" : "preservada (nunca sobrescrita)"}`,
  );
  if (dryRun) {
    io.out(`\n${block}`);
    if (result.policyAction === "created") io.out(`\n${policy}`);
  }

  if (parsed.booleans.has("--skill")) {
    const files = await skillFiles(context);
    if (files === undefined) return io.fail("A skill não veio empacotada nesta versão do pacote.");
    const actions = new Set<InitAction>();
    for (const [name, source] of files) {
      const path = joinPath(context.cwd, SKILL_FOLDER, name);
      const existing = await readIfExists(context.fs, path);
      if (existing === source) continue;
      actions.add(existing === undefined ? "created" : "updated");
      if (dryRun) continue;
      await context.fs.mkdir(dirname(path));
      await context.fs.writeFile(path, source);
    }
    const action = actions.has("updated")
      ? "updated"
      : actions.has("created")
        ? "created"
        : "unchanged";
    io.out(`✅ ${prefix}${LABELS[action]} ${SKILL_FOLDER}`);
    const old = joinPath(context.cwd, OLD_SKILL, "SKILL.md");
    if ((await readIfExists(context.fs, old)) !== undefined) {
      io.out(`⚠️ ${OLD_SKILL} é a skill antiga: apague a pasta, a nova a substitui.`);
    }
  }
  if (parsed.booleans.has("--config")) {
    const configPath = joinPath(context.cwd, CONFIG_FILE);
    const exists = (await readIfExists(context.fs, configPath)) !== undefined;
    if (!exists && !dryRun) {
      await context.fs.writeFile(configPath, EXAMPLE_CONFIG);
    }
    io.out(
      exists
        ? `✅ ${prefix}${CONFIG_FILE} já existe, mantido sem mudanças`
        : `✅ ${prefix}criado ${CONFIG_FILE}`,
    );
  }
  return 0;
}

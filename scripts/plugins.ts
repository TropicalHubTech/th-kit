// The Claude Code marketplace in `plugins/`. `bun run plugins:build` assembles the instructions each agent reads from the shared
// core and the annex of that agent; `bun run plugins:check` fails when they are stale or when a plugin would break or leak.
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";

const root = join(import.meta.dir, "..");
const plugins = join(root, "plugins");
const instructions = join(plugins, "th/instructions");
/** What the agents of the support app follow. The app reads this folder from `main` by itself, so a mistake here reaches it. */
const support = join(plugins, "support");
const SUPPORT_AGENTS = new Set([
  "triage",
  "investigation",
  "fix",
  "ui_validation",
  "reply_drafting",
  "client_leader",
]);
/** The app leaves out a skill longer than this. */
const SUPPORT_TEXT_LIMIT = 40_000;
/** Claude Code cuts the output of a hook here and never asks the model to read the rest. */
const HOOK_LIMIT = 10_000;
/** The heading of the core where the second part for Claude Code starts, to keep each part under the limit. */
const SPLIT = "\n## Work discipline";

const read = (path: string) => readFileSync(path, "utf8");

function assemble(): Map<string, string> {
  const core = read(join(instructions, "core.md"));
  const at = core.indexOf(SPLIT);
  if (at < 0) throw new Error(`core.md lost the heading "${SPLIT.trim()}", where it is split`);
  const annex = (agent: string) => read(join(instructions, `${agent}.md`));
  const whole = (agent: string) =>
    `<!-- Built by \`bun run plugins:build\`. Edit core.md or ${agent}.md. -->\n\n${core.trimEnd()}\n\n${annex(agent)}`;
  return new Map([
    ["claude-1.md", `${core.slice(0, at).trimEnd()}\n\n${annex("claude")}`],
    ["claude-2.md", core.slice(at + 1)],
    ["codex.md", whole("codex")],
    ["grok.md", whole("grok")],
  ]);
}

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    return statSync(path).isDirectory() ? files(path) : [path];
  });
}

/** Numbers and addresses that are examples by convention. */
const EXAMPLE_NUMBERS = new Set(["12345678", "87654321", "00000000"]);
const EXAMPLE_HOSTS = /@(example|exemplo|acme|co|clinica)\.com(\.br)?$/;
const LEAKS: { name: string; pattern: RegExp; isExample?: (match: string) => boolean }[] = [
  {
    name: "a secret",
    pattern:
      /\b(AKIA[0-9A-Z]{16}|gh[pousr]_\w{30,}|xox[abp]-[\w-]{10,}|pat-(na|eu)\d-[\w-]{20,}|sk-ant-[\w-]{10,})\b/g,
  },
  { name: "a private key", pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----/g },
  {
    name: "an e-mail address",
    pattern: /[\w.+-]+@[a-z0-9-]+(\.[a-z]{2,})+/gi,
    isExample: (match) => EXAMPLE_HOSTS.test(match),
  },
  {
    name: "an IP address",
    pattern: /\b(?:\d{1,3}\.){3}\d{1,3}\b/g,
    isExample: (match) => match === "127.0.0.1" || match === "0.0.0.0",
  },
  { name: "a home directory", pattern: /\/home\/[a-z]\w+/g },
  {
    name: "a number that looks like an id",
    pattern: /(?<![\w#.-])\d{8,}(?![\w.-])/g,
    isExample: (match) => EXAMPLE_NUMBERS.has(match) || /^0+$/.test(match),
  },
];

/** Function words that English prose never uses: three in a line, outside quotes and code, are a sentence in Portuguese. */
const PORTUGUESE =
  /(?<![\p{L}\p{N}_-])(não|para|uma|quando|você|são|está|que|de|da|das|dos|em|na|nas|nos|ou|se|pelo|pela|mais|só|sem|como|também|já|cada|ele|ela)(?![\p{L}\p{N}_-])/giu;
/** Words that used to be in names of skills, files and scripts. */
const PORTUGUESE_NAME =
  /(^|[-_./])(e|para|sem|que|de|da|do|com|regras?|telas?|testes?|mensagem|cliente|documentos?|fotos?|julgamento|prazos|rotina|estados?|abrir|componentes|graficos|limites|triagem)([-_.]|$)/;

/** Lines of Portuguese prose. What a person types, reads or receives is quoted or in bold, so that does not count. */
function portugueseLines(path: string, text: string): number[] {
  let isFenced = false;
  return text.split("\n").flatMap((line, index) => {
    if (/^\s*(```|~~~)/.test(line)) isFenced = !isFenced;
    if (path.endsWith(".md") && isFenced) return [];
    const prose = line.replace(/`[^`]*`|\*\*.*?\*\*|"[^"]*"|“[^”]*”|'[^']*'/g, " ");
    return (prose.match(PORTUGUESE)?.length ?? 0) >= 3 ? [index + 1] : [];
  });
}

/** The app reads one `SKILL.md` per folder and gives it to the agents its header names: anything else is left out there. */
function supportProblems(name: string): string[] {
  const where = relative(root, join(support, name));
  if (!statSync(join(support, name)).isDirectory())
    return [`${where}: only folders of skills go here`];
  if (readdirSync(join(support, name)).join() !== "SKILL.md")
    return [`${where}: exactly one SKILL.md, which is all the app reads`];
  const text = read(join(support, name, "SKILL.md"));
  const head = /^---\n([\s\S]*?)\n---\n/.exec(text)?.[1] ?? "";
  const field = (key: string) =>
    new RegExp(`^${key}:[ \\t]*(.*)$`, "m").exec(head)?.[1]?.trim() ?? "";
  const problems: string[] = [];
  if (field("name") !== name) problems.push(`${where}: the name in the header is not the folder's`);
  if (field("description") === "") problems.push(`${where}: no description`);
  const agents = field("agent")
    .split(",")
    .map((agent) => agent.trim());
  for (const agent of agents)
    if (!SUPPORT_AGENTS.has(agent)) problems.push(`${where}: no agent is called "${agent}"`);
  if (text.length > SUPPORT_TEXT_LIMIT) problems.push(`${where}: longer than the app takes`);
  return problems;
}

function check(): string[] {
  const problems: string[] = [];
  for (const [name, text] of assemble()) {
    const path = join(instructions, "built", name);
    if (!existsSync(path) || read(path) !== text)
      problems.push(`${relative(root, path)} is stale: run \`bun run plugins:build\``);
    if (name.startsWith("claude") && text.length >= HOOK_LIMIT)
      problems.push(`${name} has ${text.length} characters; a hook delivers at most ${HOOK_LIMIT}`);
  }

  const skills = readdirSync(plugins)
    .map((plugin) => join(plugins, plugin, "skills"))
    .filter((dir) => existsSync(dir))
    .flatMap((dir) => readdirSync(dir).map((name) => join(dir, name)));
  const byName = new Map<string, string>();
  for (const skill of skills) {
    const name = basename(skill);
    const where = relative(root, skill);
    if (byName.has(name)) problems.push(`${where}: the name is already taken`);
    byName.set(name, skill);
    const path = join(skill, "SKILL.md");
    const head = existsSync(path) ? /^---\n([\s\S]*?)\n---\n/.exec(read(path))?.[1] : undefined;
    if (head === undefined) {
      problems.push(`${where}: no SKILL.md with a frontmatter`);
      continue;
    }
    let frontmatter: Record<string, unknown> | undefined;
    try {
      const parsed = Bun.YAML.parse(head);
      if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed))
        frontmatter = parsed as Record<string, unknown>;
      else problems.push(`${where}: the frontmatter is not a mapping`);
    } catch {
      problems.push(`${where}: the frontmatter is not valid YAML`);
    }
    if (frontmatter !== undefined) {
      if (frontmatter.name !== name)
        problems.push(`${where}: the name in the frontmatter differs from the folder`);
      const description = frontmatter.description;
      if (typeof description !== "string" || description.trim() === "")
        problems.push(`${where}: no description`);
      else if (description.length > 1024)
        problems.push(
          `${where}: the description has ${description.length} characters; the limit is 1024`,
        );
    }
  }
  for (const name of existsSync(support) ? readdirSync(support) : [])
    problems.push(...supportProblems(name));
  // A skill points at its own files, or at those of another as `other-skill/references/x.md`.
  for (const skill of skills)
    for (const path of files(skill).filter((file) => file.endsWith(".md")))
      for (const [, owner, target] of read(path).matchAll(
        /`(?:([a-z0-9-]+)\/)?((?:references|resources|scripts)\/[^`\s<>*]+)`/g,
      )) {
        const home = owner === undefined ? skill : byName.get(owner);
        if (home !== undefined && !existsSync(join(home, target as string)))
          problems.push(`${relative(root, path)}: ${target} does not exist`);
      }

  for (const path of files(plugins)) {
    const inside = relative(plugins, path);
    // The rules of the support app move to English together with the branch that rewrites them.
    const isSupport = inside.startsWith("support/");
    if (!isSupport && PORTUGUESE_NAME.test(inside))
      problems.push(`plugins/${inside}: the name is in Portuguese`);
    if (
      !/\.(md|sh|json|toml|ts|mjs|js|py|html|scss|txt)$/.test(path) &&
      basename(path).includes(".")
    )
      continue;
    const text = read(path);
    if (!isSupport && /\.(md|sh|json|ts|mjs|js|py|scss)$/.test(path))
      for (const line of portugueseLines(path, text))
        problems.push(`${relative(root, path)}:${line}: Portuguese outside quotes`);
    // Third-party texts and test vectors carry long numbers of their own.
    const isProse = path.endsWith(".md");
    for (const { name, pattern, isExample } of LEAKS) {
      if (name.startsWith("a number") && !isProse) continue;
      for (const [match] of text.matchAll(pattern))
        if (!isExample?.(match)) problems.push(`${relative(root, path)}: ${name}: ${match}`);
    }
  }
  return problems;
}

if (process.argv.includes("--check")) {
  const problems = check();
  if (problems.length > 0) {
    console.error(`plugins: ${problems.length} problem(s)\n${problems.join("\n")}`);
    process.exit(1);
  }
  console.log("plugins: instructions up to date, skills consistent, nothing private found");
} else {
  for (const [name, text] of assemble()) {
    const path = join(instructions, "built", name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  }
  console.log("plugins: instructions built");
}

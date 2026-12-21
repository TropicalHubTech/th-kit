import { readFileSync } from "node:fs";
import { relative } from "node:path";
import { parseArgs, UsageError } from "./args.ts";
import type { ParsedArgs } from "./args.ts";
import { discoverSkills } from "./discover.ts";
import { checkSkills, defaultOptions, installSkills } from "./install.ts";
import type { SkillOptions } from "./install.ts";
import { colorEnabled, createStyle } from "./style.ts";
import type { Style } from "./style.ts";
import { findSkillDirs, validateSkillDir } from "./validate.ts";

const HELP = `th-skills: install the agent skills that ship inside @tropicalhub/* packages

Usage
  th-skills install [--target claude|agents|both] [--global] [--dry-run] [--force] [--no-agents-md]
  th-skills list
  th-skills check              exit 1 when installed skills are missing or out of date (CI, hooks)
  th-skills validate [path]    for authors: validate SKILL.md files (a skill, a skills/ folder or a package)

Options
  --target <t>     where to install: claude (.claude/skills), agents (.agents/skills) or both (default)
  --global, -g     use ~/.claude/skills and ~/.agents/skills instead of the project
  --dry-run        show what would change and write nothing
  --force          replace a folder with the same name that th-skills did not create
  --no-agents-md   do not touch the th-skills block in AGENTS.md / CLAUDE.md
  --help, -h       show this help
  --version, -v    show the version

Exit codes: 0 ok, 1 problem found (conflict, refused folder, stale or invalid skills), 2 wrong usage.
`;

function version(): string {
  const manifest = JSON.parse(
    readFileSync(new URL("../package.json", import.meta.url), "utf8"),
  ) as {
    version: string;
  };
  return manifest.version;
}

function optionsFrom(args: ParsedArgs, cwd: string): SkillOptions {
  return {
    ...defaultOptions(cwd),
    target: args.target,
    global: args.global,
    force: args.force,
    dryRun: args.dryRun,
    updateInstructionFiles: args.agentsMd,
  };
}

function runInstall(args: ParsedArgs, out: (line: string) => void, style: Style): number {
  const result = installSkills(optionsFrom(args, process.cwd()));
  const prefix = args.dryRun ? style.dim("[dry run] ") : "";
  for (const message of result.errors) out(`${style.red("error")} ${message}`);
  if (result.errors.length === 0) {
    if (result.discovery.skills.length === 0 && result.actions.length === 0)
      out(
        `No skills found in @tropicalhub/* packages (${result.discovery.packagesScanned} scanned). Run your package manager's install first.`,
      );
    const marks = {
      installed: style.green("installed"),
      updated: style.cyan("updated  "),
      unchanged: style.dim("unchanged"),
      kept: style.yellow("kept     "),
      pruned: style.yellow("pruned   "),
      refused: style.red("refused  "),
    };
    for (const action of result.actions)
      out(
        `${prefix}${marks[action.kind]} ${action.folder}/${action.skill}${action.detail ? style.dim(` (${action.detail})`) : ""}`,
      );
    for (const file of result.instructionFiles)
      out(
        `${prefix}${file.change === "updated" ? style.cyan("updated  ") : file.change === "malformed" ? style.red("skipped  ") : style.dim("unchanged")} ${file.file}${file.change === "malformed" ? style.dim(" (unbalanced th-skills markers; fix them by hand)") : ""}`,
      );
    if (args.agentsMd && result.actions.some((action) => action.kind === "kept"))
      out(
        "The th-skills block of AGENTS.md / CLAUDE.md was left as it was: not every declared package is installed.",
      );
    const changed = result.actions.filter(
      (action) => action.kind !== "unchanged" && action.kind !== "kept",
    ).length;
    out(
      `${result.ok ? style.green("done") : style.red("finished with problems")}: ${result.discovery.skills.length} skill(s), ${changed} change(s)${args.dryRun ? " (nothing written)" : ""}.`,
    );
  }
  return result.ok && !result.instructionFiles.some((file) => file.change === "malformed") ? 0 : 1;
}

function runCheck(args: ParsedArgs, out: (line: string) => void, style: Style): number {
  const result = checkSkills(optionsFrom(args, process.cwd()));
  for (const message of result.errors) out(`${style.red("error")} ${message}`);
  for (const problem of result.problems)
    out(
      `${style.red(problem.problem.padEnd(12))} ${problem.folder}/${problem.skill}: ${problem.detail}`,
    );
  if (result.ok)
    out(`${style.green("ok")}: ${result.discovery.skills.length} skill(s) up to date.`);
  else
    out(
      `${style.red("stale")}: run \`th-skills install\` (after installing dependencies) and commit the result.`,
    );
  return result.ok ? 0 : 1;
}

function runList(args: ParsedArgs, out: (line: string) => void, style: Style): number {
  const cwd = process.cwd();
  const discovery = discoverSkills(cwd);
  for (const message of discovery.errors) out(`${style.red("error")} ${message}`);
  if (discovery.skills.length === 0 && discovery.errors.length === 0)
    out(`No skills found in @tropicalhub/* packages (${discovery.packagesScanned} scanned).`);
  const check = checkSkills(optionsFrom(args, cwd));
  for (const skill of discovery.skills) {
    const bad = check.problems.filter((problem) => problem.skill === skill.name);
    const status =
      bad.length === 0
        ? style.green("installed")
        : style.yellow(bad.map((problem) => problem.problem).join("/"));
    out(
      `${style.bold(skill.name)}  ${style.dim(`${skill.packageName}@${skill.version}`)}  ${status}`,
    );
    out(
      `  ${skill.description.length > 160 ? `${skill.description.slice(0, 157)}...` : skill.description}`,
    );
  }
  return discovery.errors.length === 0 ? 0 : 1;
}

function runValidate(args: ParsedArgs, out: (line: string) => void, style: Style): number {
  const target = args.positional[0] ?? process.cwd();
  const directories = findSkillDirs(target);
  if (directories.length === 0) {
    out(`${style.red("error")} no SKILL.md found in ${target}`);
    return 1;
  }
  let failed = false;
  for (const directory of directories) {
    const report = validateSkillDir(directory);
    const label = relative(process.cwd(), directory) || ".";
    out(`${report.errors.length === 0 ? style.green("ok  ") : style.red("FAIL")} ${label}`);
    for (const message of report.errors) out(`     ${style.red("error")}   ${message}`);
    for (const message of report.warnings) out(`     ${style.yellow("warning")} ${message}`);
    failed ||= report.errors.length > 0;
  }
  return failed ? 1 : 0;
}

export function main(argv: string[]): number {
  const style = createStyle(colorEnabled(process.env, Boolean(process.stdout.isTTY)));
  const out = (line: string): void => void process.stdout.write(`${line}\n`);
  try {
    const args = parseArgs(argv);
    switch (args.command) {
      case "help":
        process.stdout.write(HELP);
        return 0;
      case "version":
        out(version());
        return 0;
      case "install":
        return runInstall(args, out, style);
      case "check":
        return runCheck(args, out, style);
      case "list":
        return runList(args, out, style);
      case "validate":
        return runValidate(args, out, style);
    }
  } catch (caught) {
    const usage = caught instanceof UsageError;
    process.stderr.write(
      `${style.red("error")} ${caught instanceof Error ? caught.message : String(caught)}\n`,
    );
    if (usage) process.stderr.write("Run `th-skills --help` for usage.\n");
    return usage ? 2 : 1;
  }
}

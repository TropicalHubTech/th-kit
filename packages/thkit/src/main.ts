import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { KITS, kitFromInput } from "./catalog.ts";
import type { Kit } from "./catalog.ts";
import { createSession } from "./picker.ts";
import type { PickerOutcome, PickerSession } from "./picker.ts";
import { printCommandForLater, printPlan, printReport, printTable } from "./print.ts";
import { findProject } from "./project.ts";
import { openSimplePicker } from "./simple.ts";
import { colorEnabled, createStyle } from "./style.ts";
import type { Style } from "./style.ts";

const HELP = `thkit: pick the THKit packages your app needs

Usage
  thkit                    choose from a table and install
  thkit add <kit...>       install without asking (queue, kit-queue and @tropicalhub/kit-queue are the same)
  thkit list [--json]      show every kit and what this project already has

Options
  --no-guides      do not copy the guides for coding agents (.claude/skills, .agents/skills)
  --dry-run        with add: show the command and run nothing
  --simple         plain questions instead of the full screen
  --no-animation   the full screen, with nothing moving
  --help, -h       show this help
  --version, -v    show the version

Exit codes: 0 ok, 1 not installed, 2 wrong usage.
`;

class UsageError extends Error {}

function parse(argv: string[]) {
  try {
    const { values, positionals } = parseArgs({
      args: argv,
      allowPositionals: true,
      allowNegative: true,
      options: {
        guides: { type: "boolean", default: true },
        animation: { type: "boolean", default: true },
        "dry-run": { type: "boolean", default: false },
        simple: { type: "boolean", default: false },
        json: { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
        version: { type: "boolean", short: "v", default: false },
      },
    });
    return { options: values, command: positionals[0], names: positionals.slice(1) };
  } catch (error) {
    throw new UsageError(error instanceof Error ? error.message : String(error));
  }
}

function version(): string {
  const manifest = readFileSync(new URL("../package.json", import.meta.url), "utf8");
  return (JSON.parse(manifest) as { version: string }).version;
}

function kitsFrom(names: readonly string[]): Kit[] {
  if (names.length === 0) throw new UsageError("Say which kits: thkit add queue mail");
  return names.map((name) => {
    const kit = kitFromInput(name);
    if (!kit)
      throw new UsageError(
        `There is no kit called "${name}". They are: ${KITS.map((entry) => entry.slug).join(", ")}.`,
      );
    return kit;
  });
}

/** Whether this command line opens the full screen, which needs Bun. The launcher asks before anything else. */
export function wantsFullScreen(argv: string[], isTerminal: boolean, hasColor: boolean): boolean {
  if (!isTerminal || !hasColor) return false;
  try {
    const { options, command } = parse(argv);
    return !command && !options.simple && !options.help && !options.version;
  } catch {
    return false;
  }
}

async function choose(
  session: PickerSession,
  options: { isFullScreen: boolean; animate: boolean; guides: boolean },
): Promise<PickerOutcome> {
  if (options.isFullScreen) {
    // The screen is native code: where it does not load, the plain questions do the same job.
    const ui = await import("./ui/index.ts").catch(() => null);
    if (ui) return ui.openPicker(session, options);
  }
  return openSimplePicker(session, options);
}

async function add(
  session: PickerSession,
  names: readonly string[],
  options: { guides: boolean; isDryRun: boolean },
  style: Style,
  print: (text: string) => void,
): Promise<number> {
  const plan = session.plan(kitsFrom(names).map((kit) => kit.slug));
  if (!session.project) {
    print(printCommandForLater(plan, style));
    return options.isDryRun ? 0 : 1;
  }
  const summary = printPlan(plan, style);
  if (summary) print(summary);
  if (options.isDryRun) return 0;
  const running = session.install(plan, { guides: options.guides });
  const onInterrupt = (): void => running.cancel();
  process.once("SIGINT", onInterrupt);
  const report = await running.finished;
  process.off("SIGINT", onInterrupt);
  print(printReport(report, style));
  return report.status === "installed" ? 0 : 1;
}

export async function main(argv: string[]): Promise<number> {
  const print = (text: string): void => console.log(text);
  const isTerminal = Boolean(process.stdout.isTTY && process.stdin.isTTY);
  const hasColor = colorEnabled(process.env, Boolean(process.stdout.isTTY));
  const style = createStyle(hasColor);
  try {
    const { options, command, names } = parse(argv);
    if (options.help) {
      print(HELP);
      return 0;
    }
    if (options.version) {
      print(version());
      return 0;
    }
    if (command !== undefined && command !== "add" && command !== "list")
      throw new UsageError(`There is no command called "${command}". Run thkit --help.`);
    const project = findProject(process.cwd());
    if (command === "list") {
      if (options.json)
        print(
          JSON.stringify(
            KITS.map((kit) => ({ ...kit, installed: project?.installed.get(kit.slug) ?? null })),
            null,
            2,
          ),
        );
      else print(printTable(project, style));
      return 0;
    }
    const session = createSession(project);
    if (command === "add")
      return await add(
        session,
        names,
        { guides: options.guides, isDryRun: options["dry-run"] },
        style,
        print,
      );
    if (!isTerminal) {
      print(printTable(project, style));
      print("  Install with: thkit add <kit...>\n");
      return 0;
    }
    const outcome = await choose(session, {
      isFullScreen: Boolean(process.versions.bun) && wantsFullScreen(argv, isTerminal, hasColor),
      animate: options.animation,
      guides: options.guides,
    });
    if (outcome.kind === "closed") return 0;
    if (outcome.kind === "command") {
      print(printCommandForLater(outcome.plan, style));
      return 0;
    }
    print(printReport(outcome.report, style));
    return outcome.report.status === "installed" ? 0 : 1;
  } catch (error) {
    console.error(
      `${style.bad("error")} ${error instanceof Error ? error.message : String(error)}`,
    );
    return error instanceof UsageError ? 2 : 1;
  }
}

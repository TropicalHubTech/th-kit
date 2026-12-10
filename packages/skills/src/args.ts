import type { Target } from "./install.ts";

export type Command = "install" | "list" | "check" | "validate" | "help" | "version";

export interface ParsedArgs {
  command: Command;
  target: Target;
  global: boolean;
  dryRun: boolean;
  force: boolean;
  agentsMd: boolean;
  positional: string[];
}

export class UsageError extends Error {}

const COMMANDS = new Set(["install", "list", "check", "validate"]);
const TARGETS = new Set(["claude", "agents", "both"]);

export function parseArgs(argv: string[]): ParsedArgs {
  const parsed: ParsedArgs = {
    command: "help",
    target: "both",
    global: false,
    dryRun: false,
    force: false,
    agentsMd: true,
    positional: [],
  };
  let commandSeen = false;
  for (let index = 0; index < argv.length; index++) {
    const argument = argv[index] as string;
    const [flag, inline] = argument.startsWith("--")
      ? (argument.split(/=(.*)/s) as [string, string?])
      : [argument];
    switch (flag) {
      case "--help":
      case "-h":
        parsed.command = "help";
        return parsed;
      case "--version":
      case "-v":
        parsed.command = "version";
        return parsed;
      case "--global":
      case "-g":
        parsed.global = true;
        break;
      case "--dry-run":
        parsed.dryRun = true;
        break;
      case "--force":
        parsed.force = true;
        break;
      case "--no-agents-md":
        parsed.agentsMd = false;
        break;
      case "--target": {
        const value = inline ?? argv[++index];
        if (value === undefined || !TARGETS.has(value))
          throw new UsageError("--target must be one of: claude, agents, both");
        parsed.target = value as Target;
        break;
      }
      default:
        if (argument.startsWith("-")) throw new UsageError(`unknown option ${argument}`);
        if (!commandSeen) {
          if (!COMMANDS.has(argument)) throw new UsageError(`unknown command "${argument}"`);
          parsed.command = argument as Command;
          commandSeen = true;
        } else parsed.positional.push(argument);
    }
  }
  if (parsed.command === "validate" ? parsed.positional.length > 1 : parsed.positional.length > 0)
    throw new UsageError(`unexpected argument "${parsed.positional.at(-1)}"`);
  return parsed;
}

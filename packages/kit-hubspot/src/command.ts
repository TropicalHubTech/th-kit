import { check, formatReport, isClean } from "./check.ts";

const USAGE = `Usage: kit-hubspot check [--fix] [--json] [--exclude <path or glob>]... <file or directory>...

Lists HubSpot API paths that lose support, with their end date and replacement.
--fix   rewrite https://api.hubapi.com/ URLs passed directly to fetch or axios, when proven identical
--json  print the report as JSON
--exclude <path or glob>  leave a file or folder out; may be repeated (quote a glob)
A line with kit-hubspot-ignore, or right below one, is left alone.
Exit code: 0 nothing left to do, 1 findings or something not checked, 2 wrong usage.
`;

export interface CommandIo {
  out(text: string): void;
  error(text: string): void;
}

/** Runs the command and returns its exit code. */
export function runCommand(argv: readonly string[], io: CommandIo, now?: number): number {
  const [command, ...rest] = argv;
  const flags: string[] = [];
  const paths: string[] = [];
  const exclude: string[] = [];
  for (let index = 0; index < rest.length; index++) {
    const argument = rest[index] as string;
    if (argument === "--exclude") exclude.push(rest[++index] ?? "");
    else (argument.startsWith("-") ? flags : paths).push(argument);
  }
  if (
    command !== "check" ||
    paths.length === 0 ||
    exclude.includes("") ||
    flags.some((f) => !["--fix", "--json"].includes(f))
  ) {
    io.error(USAGE);
    return 2;
  }
  const fix = flags.includes("--fix");
  let report;
  try {
    report = check(paths, { fix, exclude, ...(now === undefined ? {} : { now }) });
  } catch (error) {
    io.error(`kit-hubspot check: ${error instanceof Error ? error.message : String(error)}\n`);
    return 2;
  }
  io.out(
    flags.includes("--json") ? `${JSON.stringify(report, null, 2)}\n` : formatReport(report, fix),
  );
  return isClean(report) ? 0 : 1;
}
